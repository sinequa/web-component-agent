import { Injectable } from '@angular/core';

import type { PreviewTarget } from '@sinequa/agent';
import { globalConfig } from '@sinequa/atomic';
import { PreviewService } from '@sinequa/atomic-angular';

/** A `select` action, the message the base service also records in `selectedHighlightId`. */
function isSelectMessage(message: unknown): message is { action: 'select'; id: string } {
  const { action, id } = (message ?? {}) as { action?: unknown; id?: unknown };
  return action === 'select' && typeof id === 'string';
}

/**
 * {@link PreviewService} scoped to one `<sq-agent-preview>` element.
 *
 * The atomic-angular service is a root singleton with one frame slot and a window `message`
 * listener that accepts every frame on the page, so two open previews would drive each other.
 * Each element provides this subclass instead: it only listens to its own frame and posts to the
 * backend origin rather than `'*'`, so a foreign page loaded in the frame (a link followed, an
 * identity provider redirect) never receives the preview data. It also moves its frame to the cited
 * passage on each `ready`, or to the cited page once the frame reports its page count: in this bundle
 * the agent's citation chips ask for that move through `PreviewNavigationService`, which drives the
 * root service, and the root service has no frame.
 */
@Injectable()
export class ScopedPreviewService extends PreviewService {
  /** Origin of the previewed document: its URL is built on `backendUrl`. */
  private readonly frameOrigin = new URL(globalConfig.backendUrl || '', window.location.href).origin;

  /** Where to move the frame each time it loads: a highlight to select (`agentInlineReference_2`) or a page. */
  private target: PreviewTarget | undefined;

  /** Sets where to move the frame once it is ready, or clears it. */
  moveOnReady(target: PreviewTarget | undefined): void {
    this.target = target;
  }

  override receiveMessage(event: MessageEvent): void {
    if (!this.iframe || event.source !== this.iframe || event.origin !== this.frameOrigin) return;
    super.receiveMessage(event);
    if (!this.target) return;
    const type: unknown = event.data?.type;
    if ('page' in this.target) {
      // preview.js reports the page count right after `ready`. Moving then clamps to this document's
      // count, not the previous one's, and the default page it reports no longer overwrites the cited one.
      if (type === 'page-info') this.gotoPage(this.target.page);
    } else if (type === 'ready') {
      this.sendMessage({ action: 'select', id: this.target.highlightId, usePassageHighlighter: true });
    }
  }

  override sendMessage(message: unknown): void {
    // The base also keeps `selectedHighlightId` in step with every `select`; only the post differs.
    if (isSelectMessage(message)) this.selectedHighlightId.set(message.id);
    this.iframe?.postMessage(message, this.frameOrigin);
  }
}
