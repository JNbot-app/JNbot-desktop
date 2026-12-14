package com.jnbot.gametest;

import com.google.gson.GsonBuilder;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;
import net.fabricmc.fabric.api.client.gametest.v1.FabricClientGameTest;
import net.fabricmc.fabric.api.client.gametest.v1.context.ClientGameTestContext;
import net.fabricmc.fabric.api.client.gametest.v1.context.TestSingleplayerContext;
import net.fabricmc.loader.api.FabricLoader;
import net.minecraft.SharedConstants;
import net.minecraft.core.BlockPos;
import net.minecraft.core.registries.Registries;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.world.level.Level;
import net.minecraft.world.level.biome.BiomeManager;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.chunk.status.ChunkStatus;
import net.minecraft.world.level.levelgen.structure.Structure;
import net.minecraft.world.level.levelgen.structure.StructureStart;

/**
 * Captures ground truth for the bot's seed finder tests (native/seedcracker/tests/real): the world
 * seed, the hashed seed the server sends on join, nether bedrock around a spot and every structure
 * start near the overworld origin.
 *
 *   ./gradlew :1.21.11:runClientGameTest :26.3:runClientGameTest
 */
public class SeedCaptureTest implements FabricClientGameTest {
  /** Seed text, nether x, nether z. */
  private static final String[][] WORLDS = {
    {"jnbot", "0", "0"},
    {"765906787396911863", "-300", "1200"},
    {"-42", "5000", "-5000"},
  };
  /** Nether columns captured per side, about what a bot sees at view distance 8. */
  private static final int BEDROCK_SIZE = 256;
  private static final int STRUCTURE_RADIUS = 40;

  @Override
  public void runTest(ClientGameTestContext context) {
    if (!GameTests.selected("seed")) return;
    Path out = FabricLoader.getInstance().getGameDir().resolve("seed-fixtures");
    for (String[] world : WORLDS) {
      int x = Integer.parseInt(world[1]);
      int z = Integer.parseInt(world[2]);
      try (TestSingleplayerContext game = context.worldBuilder()
          .setUseConsistentSettings(false)
          .adjustSettings(settings -> settings.setSeed(world[0]))
          .create()) {
        String json = game.getServer().computeOnServer(server -> capture(server, x, z));
        try {
          Files.createDirectories(out);
          Path file = out.resolve(SharedConstants.getCurrentVersion().name() + "_" + world[0] + ".json");
          Files.writeString(file, json);
          System.out.println("[seed-capture] wrote " + file.toAbsolutePath());
        } catch (IOException e) {
          throw new RuntimeException(e);
        }
      }
    }
  }

  private static String capture(MinecraftServer server, int x, int z) {
    ServerLevel overworld = server.overworld();
    long seed = overworld.getSeed();
    JsonObject root = new JsonObject();
    root.addProperty("version", SharedConstants.getCurrentVersion().name());
    root.addProperty("seed", Long.toString(seed));
    root.addProperty("hashedSeed", Long.toString(BiomeManager.obfuscateSeed(seed)));
    root.add("nether", bedrock(server.getLevel(Level.NETHER), x, z));
    root.add("structures", structures(overworld));
    return new GsonBuilder().setPrettyPrinting().create().toJson(root);
  }

  /** Bedrock of the nether floor (y 1-4) and roof (y 123-126): per y, one hex row per z, bit 3 of a digit is the lowest x. */
  private static JsonObject bedrock(ServerLevel level, int x0, int z0) {
    for (int cx = x0 >> 4; cx <= (x0 + BEDROCK_SIZE - 1) >> 4; cx++) {
      for (int cz = z0 >> 4; cz <= (z0 + BEDROCK_SIZE - 1) >> 4; cz++) level.getChunk(cx, cz);
    }
    JsonObject area = new JsonObject();
    area.addProperty("x", x0);
    area.addProperty("z", z0);
    JsonObject layers = new JsonObject();
    for (int y : new int[] {1, 2, 3, 4, 123, 124, 125, 126}) {
      JsonArray rows = new JsonArray();
      for (int dz = 0; dz < BEDROCK_SIZE; dz++) {
        StringBuilder row = new StringBuilder();
        for (int dx = 0; dx < BEDROCK_SIZE; dx += 4) {
          int digit = 0;
          for (int i = 0; i < 4; i++) {
            if (level.getBlockState(new BlockPos(x0 + dx + i, y, z0 + dz)).is(Blocks.BEDROCK)) digit |= 8 >> i;
          }
          row.append(Character.forDigit(digit, 16));
        }
        rows.add(row.toString());
      }
      layers.add(Integer.toString(y), rows);
    }
    area.add("layers", layers);
    return area;
  }

  /** Every valid structure start within STRUCTURE_RADIUS chunks of the origin. */
  private static JsonArray structures(ServerLevel level) {
    var registry = level.registryAccess().lookupOrThrow(Registries.STRUCTURE);
    JsonArray starts = new JsonArray();
    for (int cx = -STRUCTURE_RADIUS; cx <= STRUCTURE_RADIUS; cx++) {
      for (int cz = -STRUCTURE_RADIUS; cz <= STRUCTURE_RADIUS; cz++) {
        var chunk = level.getChunk(cx, cz, ChunkStatus.STRUCTURE_STARTS, true);
        for (Map.Entry<Structure, StructureStart> entry : chunk.getAllStarts().entrySet()) {
          StructureStart start = entry.getValue();
          if (!start.isValid()) continue;
          JsonObject s = new JsonObject();
          s.addProperty("type", registry.getKey(entry.getKey()).toString());
          s.addProperty("chunkX", cx);
          s.addProperty("chunkZ", cz);
          var box = start.getBoundingBox();
          JsonArray b = new JsonArray();
          for (int v : new int[] {box.minX(), box.minY(), box.minZ(), box.maxX(), box.maxY(), box.maxZ()}) b.add(v);
          s.add("box", b);
          starts.add(s);
        }
      }
    }
    return starts;
  }
}
