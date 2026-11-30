package com.jnbot.client.accounts;

import com.jnbot.client.compat.ClientCompat;
import com.jnbot.client.ui.UiPainter;
import com.jnbot.client.ui.UiTheme;
import java.util.List;
import java.util.function.Consumer;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.Font;
import net.minecraft.client.gui.GuiGraphics;
import net.minecraft.client.gui.components.ObjectSelectionList;
import net.minecraft.client.input.MouseButtonEvent;
import net.minecraft.network.chat.Component;

final class AccountListWidget extends ObjectSelectionList<AccountListWidget.Entry> {
  private static final int ROW_H = 28;
  private static final int FACE = 20;

  private final Consumer<AccountSwitcher.Account> onPick;

  AccountListWidget(Minecraft client, int width, int height, int y, Consumer<AccountSwitcher.Account> onPick) {
    super(client, width, height, y, ROW_H);
    this.centerListVertically = false;
    this.onPick = onPick;
  }

  void show(List<AccountSwitcher.Account> accounts) {
    replaceEntries(accounts.stream().map(Entry::new).toList());
    setScrollAmount(0);
  }

  @Override
  public int getRowWidth() {
    return getWidth() - 8;
  }

  @Override
  public int getRowLeft() {
    return getX();
  }

  @Override
  protected int scrollBarX() {
    return getX() + getWidth() - 4;
  }

  @Override
  protected void renderListBackground(GuiGraphics ctx) {}

  @Override
  protected void renderListSeparators(GuiGraphics ctx) {}

  final class Entry extends ObjectSelectionList.Entry<Entry> {
    private final AccountSwitcher.Account account;

    Entry(AccountSwitcher.Account account) {
      this.account = account;
    }

    @Override
    public Component getNarration() {
      return Component.literal(account.name());
    }

    @Override
    public boolean mouseClicked(MouseButtonEvent click, boolean doubled) {
      if (!AccountSwitcher.isCurrent(account)) onPick.accept(account);
      return true;
    }

    @Override
    public void renderContent(GuiGraphics ctx, int mouseX, int mouseY, boolean hovered, float delta) {
      Font font = Minecraft.getInstance().font;
      int x = getContentX();
      int y = getContentY();
      int w = getContentWidth();
      int h = getContentHeight();
      boolean current = AccountSwitcher.isCurrent(account);

      if (current) {
        UiPainter.roundedFill(ctx, x, y, w, h, UiTheme.alpha(UiTheme.ACCENT, 0x22));
        UiPainter.accentStripe(ctx, x, y + 3, h - 6, UiTheme.ACCENT);
      } else if (hovered) {
        UiPainter.roundedFill(ctx, x, y, w, h, UiTheme.BG_ROW_HOVER);
      }

      int faceY = y + (h - FACE) / 2;
      ClientCompat.drawFace(ctx, AccountSwitcher.skin(account.uuid(), account.premium()), x + 6, faceY, FACE);

      String type = account.premium() ? "Premium" : "Cracked";
      int pillW = font.width(type) + 8;
      int pillX = x + w - pillW - 6;
      int textX = x + 6 + FACE + 8;
      int textY = y + (h - 8) / 2;
      ctx.drawString(font, UiPainter.clip(font, account.name(), pillX - textX - 16), textX, textY,
          current ? UiTheme.ACCENT : UiTheme.TEXT_PRIMARY, false);
      if (current) {
        UiPainter.statusDot(ctx, pillX - 12, y + (h - 6) / 2, UiTheme.OK);
      }
      UiPainter.pill(ctx, font, pillX, y + (h - 11) / 2, type,
          account.premium() ? UiTheme.alpha(UiTheme.OK, 0x33) : UiTheme.alpha(UiTheme.TEXT_MUTED, 0x33),
          account.premium() ? UiTheme.OK : UiTheme.TEXT_SECONDARY);
    }
  }
}
