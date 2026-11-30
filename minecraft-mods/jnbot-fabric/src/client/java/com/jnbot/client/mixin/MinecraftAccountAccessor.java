package com.jnbot.client.mixin;

import com.mojang.authlib.minecraft.UserApiService;
import net.minecraft.client.Minecraft;
import net.minecraft.client.User;
import net.minecraft.client.multiplayer.ProfileKeyPairManager;
import net.minecraft.client.multiplayer.chat.report.ReportingContext;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Mutable;
import org.spongepowered.asm.mixin.gen.Accessor;

/** Session fields swapped by the in-game account switcher. */
@Mixin(Minecraft.class)
public interface MinecraftAccountAccessor {
  @Mutable
  @Accessor("user")
  void jnbot$setUser(User user);

  @Mutable
  @Accessor("userApiService")
  void jnbot$setUserApiService(UserApiService service);

  @Mutable
  @Accessor("profileKeyPairManager")
  void jnbot$setProfileKeyPairManager(ProfileKeyPairManager manager);

  @Accessor("reportingContext")
  void jnbot$setReportingContext(ReportingContext context);
}
