import { ChangeDetectionStrategy, Component, computed, DestroyRef, effect, ElementRef, inject, input, signal, untracked } from '@angular/core';
import { watchState } from '@ngrx/signals';

import { AGENT_LIFECYCLE_EVENT_NAME, AGENT_LOGOUT_EVENT_NAME, AgentsStore, resolveAgentInstanceId, type AgentLifecycleEvent, type PreviewTarget } from '@sinequa/agent';
import { PreviewService, SelectionStore, type SelectionState } from '@sinequa/atomic-angular';

import { PreviewContentComponent } from '../preview/preview-content';
import { ScopedPreviewService } from '../preview/scoped-preview.service';

/** `detail` of `sq-preview-open` and `sq-preview-unavailable`. */
interface PreviewEventDetail {
  /** Agent instance the clicked reference belongs to. */
  instanceId: string;
  /** Sinequa id of the document. */
  id: string;
  /** Document title, when known. */
  title?: string;
  /** Source document URL, when known. It is not always openable in a browser tab. */
  url?: string;
}

/** What the capture listener saw of the current click. Valid until the click's dispatch ends. */
interface ClickRecord {
  /** Agent instance the click happened in, `''` outside any agent. */
  instanceId: string;
  /** Position of the clicked reference in its chip's list, `undefined` for any other click. */
  referenceIndex: number | undefined;
  /** Page the clicked image caption chip cites (a page screenshot), `undefined` for any other click. */
  page: number | undefined;
  /** The click landed in a citation chip but on none of its listed references. */
  unmatchedReference: boolean;
  /** The click landed in a document card, the other selection writer of the agent. */
  card: boolean;
}

/** A root selection attributed to this element's instance, with what its click says about the target. */
type AttributedSelection = Pick<SelectionState, 'article' | 'previewHighlights'> &
  Pick<ClickRecord, 'referenceIndex' | 'page'> & { id: string };

/** Host command that closes the preview of `detail.instanceId`, dispatched on `document`. */
const PREVIEW_CLOSE_COMMAND = 'sq-preview-close';

/** The agent's citation chips: in the text of an answer, and in the caption of an inline image. */
const CITATION_CHIPS = 'inline-reference, inline-image';
/** The references a citation chip lists in its dropdown: the chip selects the clicked one. */
const LISTED_REFERENCES = 'inline-reference [role="option"], inline-image [role="option"]';

const reportedMismatches = new Set<string>();

/**
 * Warns once per page when a selection no longer matches the click paths this element relies on
 * in `@sinequa/agent` 5 (the click-driven writers inside the agent: the references listed by the
 * citation chips, and the document cards), so a library upgrade that changes them does not fail
 * silently.
 */
function reportMismatch(key: string, reason: string): void {
  if (reportedMismatches.has(key)) return;
  reportedMismatches.add(key);
  console.warn(`[sq-agent-preview] ${reason}: the preview may not open. Check the reference click paths of @sinequa/agent.`);
}

/** Index of a listed reference among the options of its chip's listbox: the index the chip selects. */
function optionIndex(option: Element): number {
  return Array.from(option.parentElement?.children ?? [])
    .filter(child => child.getAttribute('role') === 'option')
    .indexOf(option);
}

/**
 * Page an image caption chip cites when its image is a page screenshot (`data-kind="page"`): the
 * library opens the document at that page, read from the start of `data-locator` (`3`, `page3`).
 */
function citedPage(chip: Element): number | undefined {
  if (chip.localName !== 'inline-image' || chip.getAttribute('data-kind') !== 'page') return undefined;
  const page = Number(/^(?:page)?(\d+)/i.exec(chip.getAttribute('data-locator') ?? '')?.[1]);
  return page > 0 ? page : undefined;
}

/**
 * Where a citation chip click moves the preview, as the library's `PreviewNavigationService` does: the
 * cited page of a page screenshot, else the chip's highlight, numbered `<category>_<index>` in the
 * previewed document. A document card's snippet is selected by the preview content itself.
 */
function citationTarget(
  previewHighlights: SelectionState['previewHighlights'],
  referenceIndex: number | undefined,
  page: number | undefined
): PreviewTarget | undefined {
  if (page !== undefined) return { page };
  const category = previewHighlights?.highlights[0]?.category;
  return category && referenceIndex !== undefined ? { highlightId: `${category}_${referenceIndex}` } : undefined;
}

/**
 * Custom-element wrapper around the document preview (the `<sq-agent-preview>` element).
 *
 * The host places it next to the `<sq-agent>` of the same `instanceId` and owns the layout. A
 * reference or document-card click in that agent opens the document here, in the preview
 * components copied from the `@sinequa/agent` demo; the element is hidden while closed.
 *
 * The citation chips are global custom elements that write the ROOT `SelectionStore` without an
 * instance id, so the element attributes each click itself: a capture-phase document listener
 * records the agent instance of the click target, and a synchronous `watchState` on the root store
 * hands the write of that same dispatch to the element of that instance. Each element then renders
 * from its own `SelectionStore` and {@link ScopedPreviewService}, so open previews never share state.
 *
 * Events (bubbling, composed): `sq-preview-open` (cancelable, before the document loads),
 * `sq-preview-closed` and `sq-preview-unavailable`. Hosts close it with the `sq-preview-close`
 * command on `document`.
 */
@Component({
  selector: 'sq-agent-preview',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PreviewContentComponent],
  providers: [SelectionStore, ScopedPreviewService, { provide: PreviewService, useExisting: ScopedPreviewService }],
  host: {
    '[class.block]': 'isOpen()',
    '[class.size-full]': 'isOpen()',
    '[class.hidden]': '!isOpen()',
    '(preview-close)': 'onInnerClose($event)'
  },
  template: `
    @if (isOpen()) {
      <PreviewContent (unavailable)="onUnavailable()" />
    }
  `
})
export class PreviewElementWrapper {
  private readonly host = inject(ElementRef).nativeElement as HTMLElement;
  /** Store written by the citation chips and document cards of every agent on the page. */
  private readonly rootSelection = inject(SelectionStore, { skipSelf: true });
  /** This element's own store, read by the preview components it renders. */
  private readonly selection = inject(SelectionStore);
  private readonly previewService = inject(ScopedPreviewService);
  private readonly agentsStore = inject(AgentsStore);

  /** Agent instance ID whose reference clicks open this preview. Required. */
  readonly instanceId = input<string>();

  /** The open preview, `undefined` while closed. */
  private readonly current = signal<PreviewEventDetail | undefined>(undefined);
  protected readonly isOpen = computed(() => !!this.current());

  private lastClick: ClickRecord | undefined;

  constructor() {
    const controller = new AbortController();
    const listening = { signal: controller.signal };
    // Capture phase: the click is recorded before the clicked control writes the store, which happens
    // before the click would bubble to the document.
    document.addEventListener('click', event => this.onClickCapture(event), { ...listening, capture: true });
    document.addEventListener(AGENT_LIFECYCLE_EVENT_NAME, event => this.onLifecycle(event), listening);
    document.addEventListener(AGENT_LOGOUT_EVENT_NAME, () => this.close(), listening);
    document.addEventListener(PREVIEW_CLOSE_COMMAND, event => this.onCloseCommand(event), listening);
    inject(DestroyRef).onDestroy(() => controller.abort());

    // Synchronous: it runs inside the store write of the library's click handler, in the same
    // dispatch as onClickCapture. Its first call happens right away, with no click to attribute.
    let started = false;
    watchState(this.rootSelection, state => {
      if (started) this.onRootSelection(state);
    });
    started = true;

    // A new instance id ends the preview opened for the previous one.
    effect(() => {
      const instanceId = this.instanceId();
      untracked(() => {
        const current = this.current();
        if (current && current.instanceId !== instanceId) this.close();
      });
    });
  }

  /** The preview's own close controls dispatch a generic `preview-close`; it stops here. */
  protected onInnerClose(event: Event): void {
    event.stopPropagation();
    this.close();
  }

  protected onUnavailable(): void {
    const current = this.current();
    if (!current) return;
    // The preview request may have answered even though the document cannot be shown.
    const record = this.previewService.previewData?.record;
    this.dispatch('sq-preview-unavailable', {
      ...current,
      title: current.title ?? (record?.title || undefined),
      url: current.url ?? (record?.url1 || undefined)
    });
  }

  private onClickCapture(event: Event): void {
    const target = event.composedPath()[0];
    if (!(target instanceof Element)) {
      this.recordClick(undefined);
      return;
    }
    const chip = target.closest(CITATION_CHIPS);
    const option = chip ? target.closest(LISTED_REFERENCES) : null;
    this.recordClick({
      instanceId: resolveAgentInstanceId(target),
      referenceIndex: option ? optionIndex(option) : undefined,
      page: chip && option ? citedPage(chip) : undefined,
      unmatchedReference: !!chip && !option,
      card: !chip && !!target.closest('documentcard, document-card')
    });
  }

  /** Every click replaces the record, so a click elsewhere never leaves a stale one behind. */
  private recordClick(click: ClickRecord | undefined): void {
    this.lastClick = click;
    // Fallback only: the store write a click causes consumes the record in the same dispatch.
    if (click) {
      setTimeout(() => {
        if (this.lastClick === click) this.lastClick = undefined;
      });
    }
  }

  private onRootSelection({ id, article, previewHighlights }: SelectionState): void {
    const click = this.lastClick;
    // Consumed before anything else: a host listener of sq-preview-open may click again.
    this.lastClick = undefined;
    if (!id) return;
    if (!click) return reportMismatch('no-click', 'A document was selected outside of a click');
    if (!click.instanceId) return reportMismatch('no-instance', 'A document was selected from outside any agent');
    if (click.unmatchedReference) return reportMismatch('chip-markup', 'A reference chip click matched no listed reference');
    if (click.referenceIndex === undefined && !click.card) return reportMismatch('writer', 'A document was selected by an unknown control');
    if (click.instanceId !== this.instanceId()) return;

    try {
      // In @sinequa/agent 5 both writers write the whole selection: a chip its highlights and no
      // article, a card its article and the snippet the preview scrolls to.
      this.open({ id, article, previewHighlights, referenceIndex: click.referenceIndex, page: click.page });
    } catch (error) {
      console.error('[sq-agent-preview] Could not open the preview', error);
    }
  }

  /** Announces the document with the cancelable `sq-preview-open`, then shows it. */
  private open({ id, article, previewHighlights, referenceIndex, page }: AttributedSelection): void {
    const instanceId = this.instanceId();
    if (!instanceId) return;
    const metas = this.agentsStore.referenceCache()[id]?.metas;
    const detail: PreviewEventDetail = {
      instanceId,
      id,
      title: article?.title || metas?.title || undefined,
      url: article?.url1 || metas?.url || undefined
    };
    if (!this.dispatch('sq-preview-open', detail, true)) return;

    // Selecting the shown document again must reload it (a retry after "unavailable"): a card writes
    // the same article object, so the store would otherwise see no change.
    if (id === this.current()?.id) this.selection.clear();
    this.selection.update({ id, article, previewHighlights, queryText: undefined });
    this.previewService.moveOnReady(citationTarget(previewHighlights, referenceIndex, page));
    this.current.set(detail);
  }

  private close(): void {
    const current = this.current();
    if (!current) return;
    this.current.set(undefined);
    // The preview component goes with it, and records the Preview_Close audit of the document it
    // showed, as the demo's preview pane does.
    this.selection.clear();
    this.previewService.setIframe(null);
    this.previewService.moveOnReady(undefined);
    this.dispatch('sq-preview-closed', { instanceId: current.instanceId });
  }

  /** A new or a loaded chat in this instance closes its preview, as the demo does on chat change. */
  private onLifecycle(event: Event): void {
    const detail = (event as CustomEvent<AgentLifecycleEvent | undefined>).detail;
    if (!detail || (detail.id !== 'NEW_CHAT_STARTED' && detail.id !== 'SAVED_CHAT_LOADING')) return;
    if (detail.instanceId === this.current()?.instanceId) this.close();
  }

  private onCloseCommand(event: Event): void {
    const instanceId = (event as CustomEvent<{ instanceId?: string } | undefined>).detail?.instanceId;
    if (instanceId && instanceId === this.current()?.instanceId) this.close();
  }

  /** Dispatches a bubbling, composed event on the host; returns `false` when a listener canceled it. */
  private dispatch(type: string, detail: PreviewEventDetail | { instanceId: string }, cancelable = false): boolean {
    return this.host.dispatchEvent(new CustomEvent(type, { detail, bubbles: true, composed: true, cancelable }));
  }
}
