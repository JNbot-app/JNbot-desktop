package com.jnbot.client.accounts;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.jnbot.client.bridge.JnbotMcBridgeClient;
import com.jnbot.client.compat.ClientCompat;
import com.jnbot.client.mixin.MinecraftAccountAccessor;
import com.mojang.authlib.GameProfile;
import com.mojang.authlib.minecraft.UserApiService;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import net.minecraft.client.Minecraft;
import net.minecraft.client.User;
import net.minecraft.client.multiplayer.ProfileKeyPairManager;
import net.minecraft.client.multiplayer.chat.report.ReportEnvironment;
import net.minecraft.client.multiplayer.chat.report.ReportingContext;
import net.minecraft.client.resources.DefaultPlayerSkin;
import net.minecraft.util.Util;
import net.minecraft.world.entity.player.PlayerSkin;

/** Alts from the JNbot app, and swapping the client's session to one of them. */
public final class AccountSwitcher {
  public record Account(String name, UUID uuid, boolean premium) {}

  /** Login can wait on a Microsoft sign-in in the app. */
  private static final int LOGIN_TIMEOUT_SECONDS = 300;
  private static final Map<UUID, PlayerSkin> SKINS = new ConcurrentHashMap<>();
  private static final Map<UUID, Boolean> SKIN_LOOKUPS = new ConcurrentHashMap<>();

  private AccountSwitcher() {}

  public static CompletableFuture<List<Account>> list() {
    return JnbotMcBridgeClient.getInstance().request("accounts.list", 10).thenApply(res -> {
      List<Account> accounts = new ArrayList<>();
      for (JsonElement el : result(res).getAsJsonArray("accounts")) {
        accounts.add(parse(el.getAsJsonObject()));
      }
      return accounts;
    });
  }

  /** Signs in through the app, then swaps the session on the client thread. */
  public static CompletableFuture<Void> switchTo(Account account) {
    JsonObject params = new JsonObject();
    params.addProperty("name", account.name());
    Minecraft mc = Minecraft.getInstance();
    return JnbotMcBridgeClient.getInstance()
        .request("accounts.login", params, LOGIN_TIMEOUT_SECONDS)
        .thenApply(AccountSwitcher::result)
        .thenAcceptAsync(session -> apply(mc, session), mc);
  }

  public static boolean isCurrent(Account account) {
    return account.name().equalsIgnoreCase(Minecraft.getInstance().getUser().getName());
  }

  /** The account's face; the default skin until a premium skin has loaded. */
  public static PlayerSkin skin(UUID uuid, boolean premium) {
    PlayerSkin loaded = SKINS.get(uuid);
    if (loaded != null) return loaded;
    if (premium && SKIN_LOOKUPS.putIfAbsent(uuid, true) == null) {
      Minecraft mc = Minecraft.getInstance();
      CompletableFuture
          .supplyAsync(() -> {
            var result = mc.services().sessionService().fetchProfile(uuid, false);
            return result != null ? result.profile() : new GameProfile(uuid, "");
          }, Util.nonCriticalIoPool())
          .thenCompose(profile -> mc.getSkinManager().get(profile))
          .thenAccept(skin -> skin.ifPresent(s -> SKINS.put(uuid, s)));
    }
    return DefaultPlayerSkin.get(uuid);
  }

  private static void apply(Minecraft mc, JsonObject session) {
    Account account = parse(session);
    String token = session.has("accessToken") ? session.get("accessToken").getAsString() : "";
    User user = new User(account.name(), account.uuid(), token, Optional.empty(), Optional.empty());
    UserApiService api = account.premium() ? ClientCompat.createUserApiService(mc, token) : UserApiService.OFFLINE;

    MinecraftAccountAccessor accessor = (MinecraftAccountAccessor) mc;
    accessor.jnbot$setUser(user);
    accessor.jnbot$setUserApiService(api);
    accessor.jnbot$setProfileKeyPairManager(account.premium()
        ? ProfileKeyPairManager.create(api, user, mc.gameDirectory.toPath())
        : ProfileKeyPairManager.EMPTY_KEY_MANAGER);
    accessor.jnbot$setReportingContext(ReportingContext.create(ReportEnvironment.local(), api));

    // Re-introduce ourselves so the app links this client to the new alt.
    JnbotMcBridgeClient.getInstance().reconnect();
  }

  private static JsonObject result(JsonObject response) {
    if (response.has("ok") && response.get("ok").getAsBoolean()) {
      return response.getAsJsonObject("result");
    }
    JsonObject error = response.has("error") ? response.getAsJsonObject("error") : null;
    throw new IllegalStateException(error != null && error.has("message")
        ? error.get("message").getAsString()
        : "JNbot app did not respond");
  }

  private static Account parse(JsonObject obj) {
    return new Account(
        obj.get("name").getAsString(),
        parseUuid(obj.get("uuid").getAsString()),
        obj.has("premium") && obj.get("premium").getAsBoolean());
  }

  /** Accepts both dashed and Mojang's undashed UUIDs. */
  private static UUID parseUuid(String raw) {
    String hex = raw.replace("-", "");
    return UUID.fromString(hex.replaceFirst(
        "(\\w{8})(\\w{4})(\\w{4})(\\w{4})(\\w{12})", "$1-$2-$3-$4-$5"));
  }
}
