import { booleanAttribute, ChangeDetectionStrategy, Component, computed, inject, Injector, input } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

import { SettingsComponent } from '@sinequa/agent';
import { OverrideUser, PrincipalStore, UserOverrideService } from '@sinequa/atomic-angular';
import { AvatarComponent, AvatarFallbackComponent, MenuComponent, MenuContentComponent, MenuItemComponent, MenuTriggerDirective, UserIcon, UserSecretIcon } from '@sinequa/galactik';

/**
 * Custom-element wrapper around {@link SettingsComponent} (the `<sq-settings>` element).
 *
 * Renders a user button that opens a popup menu holding the impersonation entry (when the
 * principal is allowed to impersonate) and the settings panel itself — the same composition
 * the demo app's sidebar footer uses.
 *
 * The menu panel and its entries use the Galactik design tokens; only the trigger lives on the
 * host page's dark sidebar, so it keeps the host-owned `sidebar-*` tokens.
 */
@Component({
  selector: 'sq-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    SettingsComponent,
    MenuComponent,
    MenuContentComponent,
    MenuItemComponent,
    MenuTriggerDirective,
    AvatarComponent,
    AvatarFallbackComponent,
    UserIcon,
    UserSecretIcon,
    TranslocoPipe
  ],
  templateUrl: './settings-wrapper.html'
})
export class SettingsElementWrapper {
  private readonly principal = inject(PrincipalStore);

  /** Initial state of the debug mode; the panel's own switch toggles it from there. */
  readonly debug = input(false, { transform: booleanAttribute });

  private readonly injector = inject(Injector);
  private readonly userOverride = inject(UserOverrideService);

  /** True when the current user may impersonate (admin and not already impersonating). */
  protected readonly allowUserOverride = this.principal.allowUserOverride;
  /** True while an impersonation is active. */
  protected readonly isOverridingUser = this.principal.isOverridingUser;

  protected readonly email = computed(() => this.principal.principal().email);
  protected readonly fullname = computed(() => this.principal.principal().fullName);
  protected readonly initials = computed(
    () =>
      this.fullname()
        ?.split(' ')
        ?.map(word => word[0]?.toUpperCase())
        ?.join('') ?? undefined
  );

  /** Dispatches the menu entry picked by the user. */
  protected onUserAction(action: unknown): void {
    if (action === 'override') this.openOverride();
    else if (action === 'revert') this.revertOverride();
  }

  /** Opens the impersonation dialog. */
  protected openOverride(): void {
    // The OOTB impersonation dialog (from `@sinequa/atomic-angular`) is a callable, mounted on demand.
    void OverrideUser.call(undefined, { injector: this.injector });
  }

  /** Reverts an active impersonation back to the real user. */
  protected revertOverride(): void {
    this.userOverride.override();
  }
}
