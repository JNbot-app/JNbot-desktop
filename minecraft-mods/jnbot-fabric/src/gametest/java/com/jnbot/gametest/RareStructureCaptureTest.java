package com.jnbot.gametest;

import com.google.gson.Gson;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import net.fabricmc.fabric.api.client.gametest.v1.FabricClientGameTest;
import net.fabricmc.fabric.api.client.gametest.v1.context.ClientGameTestContext;
import net.fabricmc.fabric.api.client.gametest.v1.context.TestSingleplayerContext;
import net.fabricmc.loader.api.FabricLoader;
import net.minecraft.SharedConstants;
import net.minecraft.core.BlockPos;
import net.minecraft.core.HolderSet;
import net.minecraft.core.registries.Registries;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.world.level.biome.BiomeManager;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.chunk.status.ChunkStatus;
import net.minecraft.world.level.levelgen.structure.BoundingBox;
import net.minecraft.world.level.levelgen.structure.Structure;
import net.minecraft.world.level.levelgen.structure.StructureStart;

/**
 * Structures too rare to show up near the origin (temples, huts, igloos, outposts, ancient cities),
 * found with /locate from a grid of spots, plus overworld bedrock at the origin. Same format as
 * StructureCaptureTest, one file per seed; captured seeds are skipped.
 *
 *   JNBOT_GAMETEST=rare JNBOT_FIXTURES=$PWD/../../native/seedcracker/tests/rare ./gradlew :1.21.11:runClientGameTest
 */
public class RareStructureCaptureTest implements FabricClientGameTest {
  private static final String[] SEEDS = {"rare"};
  private static final List<String> TYPES = List.of(
      "desert_pyramid", "jungle_pyramid", "swamp_hut", "igloo", "pillager_outpost", "ancient_city");
  private static final int PER_TYPE = 10;
  private static final int SPOT_DISTANCE = 3000;
  /** Bedrock columns captured per side at the origin. */
  private static final int BEDROCK_SIZE = 64;

  @Override
  public void runTest(ClientGameTestContext context) {
    if (!GameTests.selected("rare")) return;
    String dir = System.getenv("JNBOT_FIXTURES");
    Path out = dir != null ? Path.of(dir) : FabricLoader.getInstance().getGameDir().resolve("rare-fixtures");
    for (String seed : SEEDS) {
      String name = SharedConstants.getCurrentVersion().name() + "_" + seed + ".json";
      if (Files.exists(out.resolve(name))) continue;
      try (TestSingleplayerContext game = context.worldBuilder()
          .setUseConsistentSettings(false)
          .adjustSettings(settings -> settings.setSeed(seed))
          .create()) {
        // One structure per server call, with ticks between, so chunks unload: else memory runs out.
        JsonObject root = game.getServer().computeOnServer(RareStructureCaptureTest::header);
        JsonArray starts = new JsonArray();
        for (String type : TYPES) {
          Set<Long> seen = new HashSet<>();
          for (int i = -1; i <= 1 && seen.size() < PER_TYPE; i++) {
            for (int j = -1; j <= 1 && seen.size() < PER_TYPE; j++) {
              BlockPos spot = new BlockPos(i * SPOT_DISTANCE, 64, j * SPOT_DISTANCE);
              JsonObject found = game.getServer().computeOnServer(server -> locate(server, type, spot, seen));
              if (found != null) starts.add(found);
              System.out.println("[rare-capture] " + type + " near " + spot.toShortString() + (found != null ? ": found" : ": none new"));
              context.waitTicks(40);
            }
          }
        }
        root.add("structures", starts);
        String json = new Gson().toJson(root);
        try {
          Files.createDirectories(out);
          Files.writeString(out.resolve(name), json);
          System.out.println("[rare-capture] wrote " + out.resolve(name).toAbsolutePath());
        } catch (IOException e) {
          throw new RuntimeException(e);
        }
      }
    }
  }

  private static JsonObject header(MinecraftServer server) {
    ServerLevel level = server.overworld();
    JsonObject root = new JsonObject();
    root.addProperty("version", SharedConstants.getCurrentVersion().name());
    root.addProperty("seed", Long.toString(level.getSeed()));
    root.addProperty("hashedSeed", Long.toString(BiomeManager.obfuscateSeed(level.getSeed())));
    root.add("bedrock", bedrock(level));
    return root;
  }

  /** The nearest start of this type to a spot, when not seen before, with its telltale blocks. */
  private static JsonObject locate(MinecraftServer server, String type, BlockPos spot, Set<Long> seen) {
    ServerLevel level = server.overworld();
    var registry = level.registryAccess().lookupOrThrow(Registries.STRUCTURE);
    Structure structure = null;
    for (Structure candidate : registry) if (registry.getKey(candidate).getPath().equals(type)) structure = candidate;
    if (structure == null) return null;
    var found = level.getChunkSource().getGenerator()
        .findNearestMapStructure(level, HolderSet.direct(registry.wrapAsHolder(structure)), spot, 24, false);
    if (found == null) return null;
    int cx = found.getFirst().getX() >> 4;
    int cz = found.getFirst().getZ() >> 4;
    if (!seen.add(((long) cx << 32) ^ (cz & 0xffffffffL))) return null;
    StructureStart start = level.getChunk(cx, cz, ChunkStatus.STRUCTURE_STARTS, true).getStartForStructure(structure);
    if (start == null || !start.isValid()) return null;
    JsonObject s = new JsonObject();
    s.addProperty("type", type);
    s.addProperty("chunkX", cx);
    s.addProperty("chunkZ", cz);
    BoundingBox box = start.getBoundingBox();
    JsonArray b = new JsonArray();
    for (int v : new int[] {box.minX(), box.minY(), box.minZ(), box.maxX(), box.maxY(), box.maxZ()}) b.add(v);
    s.add("box", b);
    s.add("blocks", StructureCaptureTest.blocks(level, box, StructureCaptureTest.wooden(type)));
    return s;
  }

  /** Overworld bedrock (y -63 to -60) from the origin: per y, one hex row per z, bit 3 of a digit is the lowest x. */
  private static JsonObject bedrock(ServerLevel level) {
    for (int cx = 0; cx < BEDROCK_SIZE >> 4; cx++) for (int cz = 0; cz < BEDROCK_SIZE >> 4; cz++) level.getChunk(cx, cz);
    JsonObject layers = new JsonObject();
    for (int y = -63; y <= -60; y++) {
      JsonArray rows = new JsonArray();
      for (int z = 0; z < BEDROCK_SIZE; z++) {
        StringBuilder row = new StringBuilder();
        for (int x = 0; x < BEDROCK_SIZE; x += 4) {
          int digit = 0;
          for (int i = 0; i < 4; i++) if (level.getBlockState(new BlockPos(x + i, y, z)).is(Blocks.BEDROCK)) digit |= 8 >> i;
          row.append(Character.forDigit(digit, 16));
        }
        rows.add(row.toString());
      }
      layers.add(Integer.toString(y), rows);
    }
    return layers;
  }
}
