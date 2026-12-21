import { Injectable } from '@angular/core';

import { globalConfig } from '@sinequa/atomic';
import { PreviewService } from '@sinequa/atomic-angular';

/**
 * {@link PreviewService} scoped to one `<sq-agent-preview>` element.
 *
 * The atomic-angular service is a root singleton with one frame slot and a window `message`
 * listener that accepts every frame on the page, so two open previews would drive each other.
 * Each element provides this subclass instead: it only listens to its own frame and posts to the
 * backend origin rather than `'*'`, so a foreign page loaded in the frame (a link followed, an
 * identity provider redirect) never receives the preview data. It also selects the cited passage
 * on each `ready` of its frame: in this bundle the agent's reference chips send that selection
 * through the root service, which has no frame.
 */
@Injectable()
export class ScopedPreviewService extends PreviewService {
  /** Origin of the previewed document: its URL is built on `backendUrl`. */
  private readonly frameOrigin = new URL(globalConfig.backendUrl || '', window.location.href).origin;

  /** Highlight selected on every `ready` of the frame, for example `agentInlineReference_2`. */
  private passageId: string | undefined;

  /** Sets the highlight to select once the frame is ready, or clears it. */
  selectPassage(id: string | undefined): void {
    this.passageId = id;
  }

  override receiveMessage(event: MessageEvent): void {
    if (!this.iframe || event.source !== this.iframe || event.origin !== this.frameOrigin) return;
    super.receiveMessage(event);
    if (this.passageId && event.data?.type === 'ready') {
      this.sendMessage({ action: 'select', id: this.passageId, usePassageHighlighter: true });
    }
  }

  override sendMessage(message: unknown): void {
    this.iframe?.postMessage(message, this.frameOrigin);
  }
}
