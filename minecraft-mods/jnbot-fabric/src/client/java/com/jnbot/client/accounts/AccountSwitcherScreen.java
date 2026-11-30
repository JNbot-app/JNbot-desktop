package com.jnbot.client.accounts;

import com.jnbot.client.ui.UiPainter;
import com.jnbot.client.ui.UiTheme;
import java.util.List;
import java.util.Locale;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.GuiGraphics;
import net.minecraft.client.gui.components.Button;
import net.minecraft.client.gui.components.EditBox;
import net.minecraft.client.gui.screens.Screen;
import net.minecraft.network.chat.Component;

/** Lists the profile's alts (premium + cracked) and switches the client to one. */
public final class AccountSwitcherScreen extends Screen {
  private static final int PANEL_W = 260;
  private static final int HEADER_H = 30;
  private static final int PAD = 8;

  private final Screen parent;
  private List<AccountSwitcher.Account> accounts = List.of();
  private String status = "Loading accounts…";
  private int statusColor = UiTheme.TEXT_MUTED;
  private boolean busy;
  private EditBox search;
  private AccountListWidget list;

  public AccountSwitcherScreen(Screen parent) {
    super(Component.literal("Accounts"));
    this.parent = parent;
    AccountSwitcher.list().whenComplete((loaded, err) -> Minecraft.getInstance().execute(() -> {
      if (err != null) {
        fail(err);
        return;
      }
      accounts = loaded;
      status = loaded.isEmpty() ? "No alts in this profile" : null;
      filter();
    }));
  }

  @Override
  protected void init() {
    int x = panelX() + PAD;
    int w = PANEL_W - PAD * 2;
    int y = panelY() + HEADER_H + PAD;

    search = addRenderableWidget(new EditBox(font, x, y, w, 18, Component.literal("Search")));
    search.setHint(Component.literal("Search alts…"));
    search.setResponder(value -> filter());

    int listY = y + 18 + 6;
    list = addRenderableWidget(new AccountListWidget(
        minecraft, w, panelY() + panelH() - 34 - listY, listY, this::pick));
    list.setX(x);
    filter();

    addRenderableWidget(Button.builder(Component.literal("Back"), btn -> onClose())
        .bounds(panelX() + (PANEL_W - 96) / 2, panelY() + panelH() - 26, 96, 20).build());
    setInitialFocus(search);
  }

  private void filter() {
    if (list == null) return;
    String query = search.getValue().trim().toLowerCase(Locale.ROOT);
    list.show(accounts.stream()
        .filter(a -> a.name().toLowerCase(Locale.ROOT).contains(query))
        .toList());
  }

  private void pick(AccountSwitcher.Account account) {
    if (busy) return;
    busy = true;
    status = account.premium() ? "Signing in as " + account.name() + "…" : "Switching to " + account.name() + "…";
    statusColor = UiTheme.TEXT_MUTED;
    AccountSwitcher.switchTo(account).whenComplete((ok, err) -> Minecraft.getInstance().execute(() -> {
      busy = false;
      if (err != null) fail(err);
      else onClose();
    }));
  }

  private void fail(Throwable err) {
    Throwable cause = err.getCause() != null ? err.getCause() : err;
    status = cause.getMessage() != null ? cause.getMessage() : "Something went wrong";
    statusColor = UiTheme.ERROR;
  }

  @Override
  public void onClose() {
    minecraft.setScreen(parent);
  }

  @Override
  public void renderBackground(GuiGraphics ctx, int mouseX, int mouseY, float delta) {
    super.renderBackground(ctx, mouseX, mouseY, delta);
    ctx.fill(0, 0, width, height, UiTheme.alpha(UiTheme.BG_SCRIM, 0x66));
  }

  @Override
  public void render(GuiGraphics ctx, int mouseX, int mouseY, float delta) {
    int x = panelX();
    int y = panelY();
    UiPainter.panel(ctx, x, y, PANEL_W, panelH());
    UiPainter.roundedFill(ctx, x, y, PANEL_W, HEADER_H, UiTheme.BG_PANEL_INSET);
    UiPainter.accentStripe(ctx, x, y, HEADER_H, UiTheme.ACCENT);
    UiPainter.hr(ctx, x + 1, y + HEADER_H, PANEL_W - 2, UiTheme.BORDER);
    ctx.drawString(font, "Accounts", x + 12, y + (HEADER_H - 8) / 2, UiTheme.TEXT_PRIMARY, false);

    super.render(ctx, mouseX, mouseY, delta);

    if (accounts.isEmpty()) {
      if (status != null) {
        ctx.drawCenteredString(font, UiPainter.clip(font, status, PANEL_W - PAD * 4),
            x + PANEL_W / 2, list.getY() + 12, statusColor);
      }
    } else {
      // Progress and errors share the header with the alt count.
      String right = status != null ? status : String.valueOf(accounts.size());
      right = UiPainter.clip(font, right, PANEL_W - 90);
      ctx.drawString(font, right, x + PANEL_W - 12 - font.width(right), y + (HEADER_H - 8) / 2,
          status != null ? statusColor : UiTheme.TEXT_MUTED, false);
    }
  }

  private int panelX() {
    return (width - PANEL_W) / 2;
  }

  private int panelY() {
    return (height - panelH()) / 2;
  }

  private int panelH() {
    return Math.min(height - 40, 280);
  }
}
