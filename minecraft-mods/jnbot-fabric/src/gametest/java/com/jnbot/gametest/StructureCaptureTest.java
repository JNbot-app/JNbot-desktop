package com.jnbot.gametest;

import com.google.gson.Gson;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import net.fabricmc.fabric.api.client.gametest.v1.FabricClientGameTest;
import net.fabricmc.fabric.api.client.gametest.v1.context.ClientGameTestContext;
import net.fabricmc.fabric.api.client.gametest.v1.context.TestSingleplayerContext;
import net.fabricmc.loader.api.FabricLoader;
import net.minecraft.SharedConstants;
import net.minecraft.core.BlockPos;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.core.registries.Registries;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.world.level.biome.BiomeManager;
import net.minecraft.world.level.chunk.status.ChunkStatus;
import net.minecraft.world.level.levelgen.structure.BoundingBox;
import net.minecraft.world.level.levelgen.structure.Structure;
import net.minecraft.world.level.levelgen.structure.StructureStart;

/**
 * Captures the telltale blocks of every overworld structure near the origin of a few worlds, for the
 * bot's structure clues (app/src/main/src/workers/bot/seedFinder/structureClues.ts and its test).
 * Worlds already captured are skipped, so a run that timed out can simply be started again.
 *
 *   JNBOT_GAMETEST=structures JNBOT_FIXTURES=$PWD/../../native/seedcracker/tests/structures \
 *     ./gradlew :1.21.11:runClientGameTest
 */
public class StructureCaptureTest implements FabricClientGameTest {
  private static final String[] SEEDS = {
    "jnbot", "765906787396911863", "-42", "1", "2025", "seedfinder", "village", "ocean", "-7000000000000000001",
    "123456789", "minecraft", "pika", "4242", "-1"};
  private static final int RADIUS = 40;
  /** Starts this test leaves out: placed per chunk (not on a region grid) or with no telltale blocks. */
  private static final Set<String> SKIPPED = Set.of("mineshaft", "mineshaft_mesa", "buried_treasure", "stronghold");
  /** Blocks structures place that terrain and most player builds do not. */
  private static final Set<String> TELLTALE = Set.of(
      "blue_terracotta", "orange_terracotta", "chiseled_stone_bricks", "mossy_cobblestone", "potted_red_mushroom",
      "cauldron", "white_carpet", "bell", "trial_spawner", "vault", "reinforced_deepslate",
      "crying_obsidian", "obsidian", "gold_block", "netherrack", "sea_lantern", "dark_prismarine",
      "prismarine_bricks", "suspicious_gravel", "suspicious_sand", "mossy_stone_bricks", "cracked_stone_bricks",
      "stone_bricks", "chiseled_sandstone", "cut_sandstone", "dark_oak_log", "birch_planks", "white_wall_banner",
      "white_banner", "chest", "spawner", "hay_block", "tnt", "stone_pressure_plate", "tripwire_hook", "dispenser",
      "lever", "sticky_piston", "snow_block", "ice", "crafting_table", "furnace", "red_bed", "cobblestone",
      "light_gray_carpet", "brewing_stand", "polished_andesite", "polished_diorite", "smooth_sandstone", "sandstone");
  private static final String[] WOOD = {"_planks", "_log", "_wood", "_stairs", "_slab", "_fence", "_trapdoor", "_door"};

  @Override
  public void runTest(ClientGameTestContext context) {
    if (!GameTests.selected("structures")) return;
    // The run folder is wiped on every run: write elsewhere when asked.
    String dir = System.getenv("JNBOT_FIXTURES");
    Path out = dir != null ? Path.of(dir) : FabricLoader.getInstance().getGameDir().resolve("structure-fixtures");
    for (String seed : SEEDS) {
      String name = SharedConstants.getCurrentVersion().name() + "_" + seed + ".json";
      if (Files.exists(out.resolve(name))) continue;
      try (TestSingleplayerContext game = context.worldBuilder()
          .setUseConsistentSettings(false)
          .adjustSettings(settings -> settings.setSeed(seed))
          .create()) {
        String json = game.getServer().computeOnServer(StructureCaptureTest::capture);
        try {
          Files.createDirectories(out);
          Path file = out.resolve(name);
          Files.writeString(file, json);
          System.out.println("[structure-capture] wrote " + file.toAbsolutePath());
        } catch (IOException e) {
          throw new RuntimeException(e);
        }
      }
    }
  }

  private static String capture(MinecraftServer server) {
    ServerLevel level = server.overworld();
    var registry = level.registryAccess().lookupOrThrow(Registries.STRUCTURE);
    JsonObject root = new JsonObject();
    root.addProperty("version", SharedConstants.getCurrentVersion().name());
    root.addProperty("seed", Long.toString(level.getSeed()));
    root.addProperty("hashedSeed", Long.toString(BiomeManager.obfuscateSeed(level.getSeed())));
    JsonArray starts = new JsonArray();
    for (int cx = -RADIUS; cx <= RADIUS; cx++) {
      for (int cz = -RADIUS; cz <= RADIUS; cz++) {
        var chunk = level.getChunk(cx, cz, ChunkStatus.STRUCTURE_STARTS, true);
        for (Map.Entry<Structure, StructureStart> entry : chunk.getAllStarts().entrySet()) {
          StructureStart start = entry.getValue();
          String type = registry.getKey(entry.getKey()).getPath();
          if (!start.isValid() || SKIPPED.contains(type)) continue;
          JsonObject s = new JsonObject();
          s.addProperty("type", type);
          s.addProperty("chunkX", cx);
          s.addProperty("chunkZ", cz);
          BoundingBox box = start.getBoundingBox();
          JsonArray b = new JsonArray();
          for (int v : new int[] {box.minX(), box.minY(), box.minZ(), box.maxX(), box.maxY(), box.maxZ()}) b.add(v);
          s.add("box", b);
          s.add("blocks", blocks(level, box, wooden(type)));
          starts.add(s);
        }
      }
    }
    root.add("structures", starts);
    return new Gson().toJson(root);
  }

  /**
   * Telltale blocks in the box's columns once its chunks are fully generated: block name → flat x, y,
   * z list. Every height is read, as ocean structures move down to the floor after their box is set.
   */
  static boolean wooden(String type) {
    return type.startsWith("shipwreck") || type.equals("swamp_hut") || type.equals("pillager_outpost");
  }

  static JsonObject blocks(ServerLevel level, BoundingBox box, boolean wood) {
    for (int cx = box.minX() >> 4; cx <= box.maxX() >> 4; cx++) {
      for (int cz = box.minZ() >> 4; cz <= box.maxZ() >> 4; cz++) level.getChunk(cx, cz);
    }
    Map<String, JsonArray> found = new TreeMap<>();
    BlockPos.MutableBlockPos pos = new BlockPos.MutableBlockPos();
    for (int x = box.minX(); x <= box.maxX(); x++) {
      for (int z = box.minZ(); z <= box.maxZ(); z++) {
        for (int y = level.getMinY(); y < level.getMaxY(); y++) {
          String name = BuiltInRegistries.BLOCK.getKey(level.getBlockState(pos.set(x, y, z)).getBlock()).getPath();
          if (!TELLTALE.contains(name) && !(wood && isWood(name))) continue;
          JsonArray list = found.computeIfAbsent(name, k -> new JsonArray());
          list.add(x);
          list.add(y);
          list.add(z);
        }
      }
    }
    JsonObject result = new JsonObject();
    found.forEach(result::add);
    return result;
  }

  private static boolean isWood(String name) {
    for (String suffix : WOOD) if (name.endsWith(suffix)) return true;
    return false;
  }
}
