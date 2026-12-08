import { ChangeDetectionStrategy, Component, computed, DestroyRef, effect, ElementRef, inject, input, output, resource, signal, untracked, viewChild } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { DomSanitizer } from '@angular/platform-browser';
import { TranslocoPipe } from '@jsverse/transloco';
import { getState } from '@ngrx/signals';
import { catchError, of } from 'rxjs';

import { Article, CustomHighlights, globalConfig, PreviewData } from '@sinequa/atomic';
import { AppStore, PreviewHighlights, PreviewNavigator, PreviewService, SelectionStore } from '@sinequa/atomic-angular';
import { BreakpointObserverService, SpinnerIcon } from '@sinequa/galactik';
import { cn } from 'cn';

import { PreviewActionsComponent } from './preview-actions';

// Copy of the @sinequa/agent demo component (sba/agent/projects/demo/src/app/components/preview/).
// Changes for the embedded context: the document URL is built on the backend URL instead of the
// page origin; the probe sends credentials and needs a 200 without redirect; the frame waits for
// preview.js to report ready (see watchFrameReady); the unavailable state is emitted
// (`unavailable`); the spinner is a Galactik icon, as Font Awesome is not loaded, and `cn` and the
// breakpoint service come from `cn` and Galactik, as this bundle has no @sinequa/ui.

/** Grace period, after a frame load, for preview.js to report `ready`. */
const FRAME_READY_TIMEOUT_MS = 5000;

/**
 * Preview content component
 *
 * Usage:
 * ```html
 * <preview-content
 *    [article]="article">
 * </preview-content>
 * ```
 * Where `article` is the article to preview.
 * This component displays the preview content of the selected article inside an iframe.
 * It also includes preview actions and navigation controls.
 */
@Component({
  selector: 'preview-content, PreviewContent, previewcontent',
  imports: [TranslocoPipe, PreviewActionsComponent, PreviewNavigator, SpinnerIcon],
  template: `
    @if (previewDataResource.isLoading() || previewValidationResource.isLoading()) {
      <div class="flex h-full w-full items-center justify-center">
        <SpinnerIcon class="text-primary mb-6 size-15 animate-spin" />
      </div>
    } @else if (frameAllowed()) {
      <div class="relative flex h-[calc(100%-0.5rem)] flex-col gap-4">
        <preview-navigator class="bg-muted/90 absolute top-4 left-8 rounded-md text-sm" />
        <preview-actions
          [class]="
            cn(
              'bg-muted/90 absolute right-4 inline-flex justify-end rounded-md',
              breakpointService.isMobile() ? 'bottom-4' : 'top-4'
            )
          " />
        <iframe
          #preview
          frameborder="0"
          class="h-full grow rounded-sm bg-[#ffff] shadow-xs"
          [src]="previewUrl()"
          (load)="onFrameLoad($event)"></iframe>
        @if (!frameReady()) {
          <div class="bg-background absolute inset-0 flex items-center justify-center">
            <SpinnerIcon class="text-primary mb-6 size-15 animate-spin" />
          </div>
        }
      </div>
    } @else if (isUnavailable()) {
      <div class="flex h-full w-full flex-col items-center justify-center gap-4">
        <div class="text-center text-xl">
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" class="mb-6 h-16 w-16 fill-current text-secondary" aria-hidden="true">
            <path d="M448 80c8.8 0 16 7.2 16 16V415.8l-5-6.5-136-176c-4.5-5.9-11.6-9.4-19-9.4s-14.4 3.5-19 9.4L178.7 374.5 170 362.9c-4.5-5.8-11.5-9.2-18.8-9.2s-14.3 3.3-18.8 9.2L100 421.4l-6 7.6H64V96c0-8.8 7.2-16 16-16H448zM64 32C28.7 32 0 60.7 0 96V416c0 35.3 28.7 64 64 64H448c35.3 0 64-28.7 64-64V96c0-35.3-28.7-64-64-64H64zm80 192a48 48 0 1 0 0-96 48 48 0 1 0 0 96z"/>
          </svg>
          <span>{{ 'previewUnavailable' | transloco }}</span>
        </div>
        <button (click)="closePreview()" class="rounded-md border px-4 py-2 text-sm text-secondary hover:bg-muted">
          {{ 'close' | transloco }}
        </button>
      </div>
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [
    `
      :host {
        display: block;
        height: 100%;
      }
    `
  ]
})
export class PreviewContentComponent {
  cn = cn;
  iframe = viewChild<ElementRef<HTMLIFrameElement>>('preview');
  private readonly el = inject(ElementRef);

  breakpointService = inject(BreakpointObserverService);
  protected readonly appStore = inject(AppStore);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly selectionStore = inject(SelectionStore);
  private readonly previewService = inject(PreviewService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly queryName = this.appStore.getDefaultQuery()?.name || '_query';

  /**
   * The article to be previewed.
   * @remarks
   * This input property accepts an Article object or undefined.
   * When undefined, it indicates that we use the selection store's current article.
   */
  article = input<Article | undefined>(undefined);
  protected id = computed<string | undefined>(() => {
    const { id } = this.article() || getState(this.selectionStore);
    return id;
  });
  protected previewHighlights = computed<PreviewHighlights | undefined>(() => {
    const { previewHighlights } = getState(this.selectionStore);
    return previewHighlights;
  });
  protected queryText = computed<string | undefined>(() => {
    const { queryText } = getState(this.selectionStore);
    return queryText;
  });

  /** The last document this pane asked a preview of, closed (and audited) when the pane goes away. */
  private previewedId: string | undefined;

  /* resources */
  public readonly previewDataResource = rxResource<
    PreviewData | undefined,
    { id: string; text: string; previewHighlights: CustomHighlights[] }
  >({
    params: () => {
      const id = this.id() || getState(this.selectionStore).id || '';
      const { queryText = '', previewHighlights = { highlights: [] } } = getState(this.selectionStore);
      return { id: id, text: queryText, previewHighlights: previewHighlights?.highlights };
    },
    defaultValue: undefined,
    stream: ({ params: { id, text, previewHighlights } }) => {
      if (id) {
        this.previewedId = id;
        return this.previewService.preview(id, { name: this.queryName, text }, previewHighlights).pipe(
          catchError(() => {
            this.previewService.DOMContentLoaded.set(true);
            return of(undefined);
          })
        );
      }
      return of(undefined);
    }
  });

  previewData = computed(() => {
    if (this.previewDataResource.hasValue()) {
      return this.previewDataResource.value();
    }
    return undefined;
  });

  readonly previewUrl = computed(() => {
    const previewData = this.previewData();
    if (!previewData) return undefined;

    // Update the preview service with the current preview data
    this.previewService.setPreviewData(previewData);

    return previewData.documentCachedContentUrl
      ? this.sanitizer.bypassSecurityTrustResourceUrl(`${globalConfig.backendUrl}${previewData.documentCachedContentUrl}`)
      : undefined;
  });

  /**
   * A resource that validates the preview content by checking if the cached document URL is accessible.
   *
   * @remarks
   * This resource performs a HEAD request to verify that the cached content exists and is accessible.
   * The validation depends on both the preview URL and the document cached content URL being available.
   *
   * @returns An object with an `isValid` boolean property indicating whether the preview content is accessible,
   * or `undefined` if an error occurs during the fetch operation.
   *
   * When the fetch fails, it sets the `DOMContentLoaded` signal to `true` on the preview service before returning undefined.
   */
  previewValidationResource = resource({
    params: () => ({ url: this.previewUrl(), previewData: this.previewData() }),
    defaultValue: undefined,
    loader: async ({ params, abortSignal }) => {
      try {
        if (!params.url || !params.previewData?.documentCachedContentUrl) {
          throw new Error('Invalid parameters for preview validation');
        }

        // The session cookie must reach a cross-origin backend too, and a redirect (an expired
        // session sent to a login page) is not the document.
        const response = await fetch(`${globalConfig.backendUrl}${params.previewData.documentCachedContentUrl}`, {
          method: 'HEAD',
          credentials: 'include',
          signal: abortSignal
        });
        return { isValid: response.status === 200 && !response.redirected };
      } catch {
        // In case of an error during fetch, we consider the preview as invalid
        // and stop the loading indicator.
        this.previewService.DOMContentLoaded.set(true);
        return undefined;
      }
    }
  });

  /** Emits when the preview ends unavailable: failed request, probe other than 200, refused frame. */
  readonly unavailable = output<void>();

  /** Set once preview.js reported `ready` from this component's frame. */
  protected readonly frameReady = signal(false);
  /** Set when the frame loaded but preview.js never reported `ready`. */
  protected readonly frameBlocked = signal(false);
  private readyTimer: ReturnType<typeof setTimeout> | undefined;

  protected readonly frameAllowed = computed(
    () =>
      !!this.previewUrl() &&
      this.previewValidationResource.hasValue() &&
      this.previewValidationResource.value()?.isValid === true &&
      !this.frameBlocked()
  );
  protected readonly isUnavailable = computed(
    () => !this.previewDataResource.isLoading() && !this.previewValidationResource.isLoading() && !this.frameAllowed()
  );

  constructor() {
    // Set the iframe's contentWindow in the preview service when the iframe is available
    // the iframe is available when the canLoadIframe signal is true
    effect(() => {
      const iframeElement = this.iframe();
      if (!iframeElement) return;

      this.previewService.setIframe(iframeElement.nativeElement.contentWindow);
    });

    // Scroll to the selected passage once the preview script is initialised (`ready`), not on the
    // iframe `load` event, which fires before the preview can select anything. Only this component's
    // own iframe is listened to: other iframes can share the window.
    const controller = new AbortController();
    window.addEventListener('message', event => this.onFrameMessage(event), { signal: controller.signal });

    this.destroyRef.onDestroy(() => {
      controller.abort();
      clearTimeout(this.readyTimer);
      // The document this pane opened, not the selection's: the element clears its selection before
      // the pane is torn down, and the close audit would be skipped.
      const id = this.previewedId;
      if (id) {
        this.previewDataResource.destroy();
        this.previewService.close(id, { name: this.queryName });
      }
    });

    // A new document restarts the frame's ready handshake.
    effect(() => {
      this.previewUrl();
      untracked(() => {
        clearTimeout(this.readyTimer);
        this.frameReady.set(false);
        this.frameBlocked.set(false);
      });
    });

    effect(() => {
      if (this.isUnavailable()) untracked(() => this.unavailable.emit());
    });
  }

  protected closePreview(): void {
    this.el.nativeElement.dispatchEvent(new CustomEvent('preview-close', { bubbles: true }));
  }

  /**
   * Each document load of the frame starts the ready handshake (see watchFrameReady). The @if inserts
   * the frame before [src] is bound, so it first loads about:blank: only the document's own load, or
   * the error page of a refused frame, starts the grace period.
   */
  protected onFrameLoad(event: Event): void {
    if ((event.target as HTMLIFrameElement | null)?.getAttribute('src')) this.watchFrameReady();
  }

  /**
   * preview.js posts `ready` from this component's frame once the document is ready. Unlike the demo's
   * shared service, the preview service is this element's own: the frame needs no `setIframe` again.
   */
  private onFrameMessage(event: MessageEvent): void {
    if (event.data?.type !== 'ready' || event.source !== this.iframe()?.nativeElement.contentWindow) return;
    clearTimeout(this.readyTimer);
    this.frameReady.set(true);
    this.onPreviewReady();
  }

  /**
   * Selects (and scrolls to) the passage designated by `previewHighlights.snippetId`, if any: for
   * example the best-scored chunk of a document clicked in the search tool card.
   */
  private onPreviewReady(): void {
    const { previewHighlights } = getState(this.selectionStore);
    if (previewHighlights?.snippetId === undefined) return;

    this.previewService.sendMessage({
      action: 'select',
      id: `snippet_${previewHighlights.snippetId}`,
      usePassageHighlighter: true
    });
  }

  /**
   * Each document load of the frame (re)starts a grace period for preview.js to report `ready`.
   * Without it, the backend refused the framing (CSP frame-ancestors, X-Frame-Options) or did not
   * inject preview.js, so the preview is reported unavailable instead of leaving a blank frame. Time
   * in a hidden tab, or while the frame has no box (a hidden container), does not count: the frame
   * does not render then, so preview.js cannot report.
   */
  private watchFrameReady(): void {
    if (this.frameReady()) return;
    clearTimeout(this.readyTimer);
    this.readyTimer = setTimeout(() => {
      if (this.frameReady()) return;
      if (document.visibilityState !== 'visible' || !this.iframe()?.nativeElement.getClientRects().length) {
        this.watchFrameReady();
        return;
      }
      console.warn(
        '[sq-agent-preview] The preview frame never reported ready: the backend refused the framing (CSP frame-ancestors, X-Frame-Options) or did not inject preview.js.'
      );
      this.frameBlocked.set(true);
    }, FRAME_READY_TIMEOUT_MS);
  }
}
