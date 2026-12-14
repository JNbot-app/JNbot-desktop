package com.jnbot.gametest;

import com.google.gson.GsonBuilder;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import net.fabricmc.fabric.api.client.gametest.v1.FabricClientGameTest;
import net.fabricmc.fabric.api.client.gametest.v1.context.ClientGameTestContext;
import net.fabricmc.fabric.api.client.gametest.v1.context.TestSingleplayerContext;
import net.fabricmc.loader.api.FabricLoader;
import net.minecraft.SharedConstants;
import net.minecraft.client.Minecraft;
import net.minecraft.client.model.geom.builders.UVPair;
import net.minecraft.client.multiplayer.ClientLevel;
import net.minecraft.core.BlockPos;
import net.minecraft.core.Direction;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.util.RandomSource;
import net.minecraft.world.level.block.RenderShape;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.block.state.properties.Property;
import net.minecraft.world.level.levelgen.Heightmap;
import org.joml.Vector3fc;
//? if >=26.1 {
/*import net.minecraft.client.renderer.block.dispatch.BlockStateModel;
import net.minecraft.client.renderer.block.dispatch.BlockStateModelPart;
import net.minecraft.client.resources.model.geometry.BakedQuad;
*///?} else {
import net.minecraft.client.renderer.block.model.BakedQuad;
import net.minecraft.client.renderer.block.model.BlockModelPart;
import net.minecraft.client.renderer.block.model.BlockStateModel;
//?}

/**
 * Captures what the real renderer shows around fixed spots in real worlds made from a seed, for the
 * website's coordinate finder tests (websitev3/tests/coordinate-finder/real). For every block face
 * next to air it records the sprite and the directions the texture's u and v axes point, using the
 * game's own model set, BlockState.getSeed and RandomSource, like the chunk compiler does.
 *
 *   ./gradlew :1.21.11:runClientGameTest :26.3:runClientGameTest
 */
public class RotationCaptureTest implements FabricClientGameTest {
  /** Seed, x, z. The player stands on the highest dry block there, or the first one east of it. */
  private static final String[][] SPOTS = {
    {"jnbot", "0", "0"},
    {"12345", "1000", "-2500"},
    {"-42", "-7777", "3333"},
    {"rotations", "250000", "-180000"},
  };
  private static final int RADIUS = 5;
  private static final int BELOW = 4;
  private static final int ABOVE = 3;

  @Override
  public void runTest(ClientGameTestContext context) {
    if (!GameTests.selected("rotation")) return;
    Path out = FabricLoader.getInstance().getGameDir().resolve("rotation-fixtures");
    for (String[] spot : SPOTS) {
      String seed = spot[0];
      int x = Integer.parseInt(spot[1]);
      int z = Integer.parseInt(spot[2]);
      try (TestSingleplayerContext world = context.worldBuilder()
          .setUseConsistentSettings(false)
          .adjustSettings(settings -> settings.setSeed(seed))
          .create()) {
        BlockPos stand = world.getServer().computeOnServer(server -> dryLand(server.overworld(), x, z));
        world.getServer().runCommand("gamemode spectator @a");
        world.getServer().runCommand("tp @a " + (stand.getX() + 0.5) + " " + (stand.getY() + 1) + " " + (stand.getZ() + 0.5));
        //? if >=26.1 {
        /*world.getConnection().waitForChunksRender();
        *///?} else
        world.getClientWorld().waitForChunksRender();
        String json = context.computeOnClient(client -> capture(client, seed, stand));
        try {
          Files.createDirectories(out);
          Path file = out.resolve(SharedConstants.getCurrentVersion().name() + "_" + seed + ".json");
          Files.writeString(file, json);
          System.out.println("[rotation-capture] wrote " + file.toAbsolutePath());
        } catch (IOException e) {
          throw new RuntimeException(e);
        }
      }
    }
  }

  /** The top block of the first column east of x, z that is not under water, a chunk at a time. */
  private static BlockPos dryLand(ServerLevel level, int x, int z) {
    for (int cx = x; ; cx += 16) {
      level.getChunk(cx >> 4, z >> 4);
      BlockPos top = new BlockPos(cx, level.getHeight(Heightmap.Types.MOTION_BLOCKING_NO_LEAVES, cx, z) - 1, z);
      if (level.getBlockState(top).getFluidState().isEmpty()) return top;
    }
  }

  private static String capture(Minecraft client, String seed, BlockPos stand) {
    ClientLevel level = client.level;
    JsonArray blocks = new JsonArray();
    for (int dy = -BELOW; dy <= ABOVE; dy++) {
      for (int dz = -RADIUS; dz <= RADIUS; dz++) {
        for (int dx = -RADIUS; dx <= RADIUS; dx++) {
          BlockPos pos = stand.offset(dx, dy, dz);
          BlockState state = level.getBlockState(pos);
          if (state.isAir() || state.getRenderShape() != RenderShape.MODEL) continue;
          JsonObject faces = new JsonObject();
          String shown = null;
          boolean random = false;
          // Spread seeds: nearby ones share their top bits, which is all nextInt looks at.
          for (long probe = 0; probe < 32; probe++) {
            String other = signature(client, state, probe * 0x9E3779B97F4A7C15L);
            if (shown == null) shown = other;
            else if (!shown.equals(other)) random = true;
          }
          List<?> parts = parts(client, state, state.getSeed(pos));
          for (Direction dir : Direction.values()) {
            if (!level.getBlockState(pos.relative(dir)).isAir()) continue;
            JsonObject face = fullFace(parts, dir);
            if (face != null) faces.add(dir.getSerializedName(), face);
          }
          if (faces.isEmpty()) continue;
          JsonObject block = new JsonObject();
          block.addProperty("dx", dx);
          block.addProperty("dy", dy);
          block.addProperty("dz", dz);
          block.addProperty("block", BuiltInRegistries.BLOCK.getKey(state.getBlock()).getPath());
          JsonObject props = new JsonObject();
          for (Property<?> property : state.getProperties()) props.addProperty(property.getName(), valueName(state, property));
          block.add("state", props);
          block.addProperty("random", random);
          block.add("faces", faces);
          blocks.add(block);
        }
      }
    }
    JsonObject root = new JsonObject();
    root.addProperty("version", SharedConstants.getCurrentVersion().name());
    root.addProperty("seed", seed);
    JsonArray standAt = new JsonArray();
    standAt.add(stand.getX());
    standAt.add(stand.getY());
    standAt.add(stand.getZ());
    root.add("stand", standAt);
    root.add("blocks", blocks);
    return new GsonBuilder().setPrettyPrinting().create().toJson(root);
  }

  private static <T extends Comparable<T>> String valueName(BlockState state, Property<T> property) {
    return property.getName(state.getValue(property));
  }

  /** What a state renders with a given random seed, to tell random blocks from fixed ones. */
  private static String signature(Minecraft client, BlockState state, long seed) {
    StringBuilder out = new StringBuilder();
    for (Direction dir : Direction.values()) {
      JsonObject face = fullFace(parts(client, state, seed), dir);
      out.append(face);
    }
    return out.toString();
  }

  /** The model parts the chunk compiler collects for this seed. */
  private static List<?> parts(Minecraft client, BlockState state, long seed) {
    //? if >=26.1 {
    /*BlockStateModel model = client.getModelManager().getBlockStateModelSet().get(state);
    List<BlockStateModelPart> parts = new ArrayList<>();
    *///?} else {
    BlockStateModel model = client.getBlockRenderer().getBlockModel(state);
    List<BlockModelPart> parts = new ArrayList<>();
    //?}
    model.collectParts(RandomSource.create(seed), parts);
    return parts;
  }

  /** The first quad on a side that covers the whole side: its sprite and u/v directions. */
  private static JsonObject fullFace(List<?> parts, Direction dir) {
    for (Object part : parts) {
      //? if >=26.1 {
      /*List<BakedQuad> quads = ((BlockStateModelPart) part).getQuads(dir);
      *///?} else
      List<BakedQuad> quads = ((BlockModelPart) part).getQuads(dir);
      for (BakedQuad quad : quads) {
        if (!coversSide(quad, dir)) continue;
        JsonObject face = new JsonObject();
        //? if >=26.1 {
        /*face.addProperty("texture", quad.materialInfo().sprite().contents().name().toString());
        *///?} else
        face.addProperty("texture", quad.sprite().contents().name().toString());
        face.addProperty("u", axis(quad, true));
        face.addProperty("v", axis(quad, false));
        return face;
      }
    }
    return null;
  }

  private static boolean coversSide(BakedQuad quad, Direction dir) {
    float[] min = {1, 1, 1};
    float[] max = {0, 0, 0};
    for (int i = 0; i < 4; i++) {
      Vector3fc p = quad.position(i);
      float[] c = {p.x(), p.y(), p.z()};
      for (int a = 0; a < 3; a++) {
        min[a] = Math.min(min[a], c[a]);
        max[a] = Math.max(max[a], c[a]);
      }
    }
    int normal = dir.getAxis().ordinal();
    for (int a = 0; a < 3; a++) {
      if (a != normal && (min[a] > 1e-4f || max[a] < 1 - 1e-4f)) return false;
    }
    return true;
  }

  /** The world direction ("+x", "-z", …) in which u (or v) grows across the quad. */
  private static String axis(BakedQuad quad, boolean u) {
    for (int a = 0; a < 4; a++) {
      for (int b = 0; b < 4; b++) {
        float[] ta = uv(quad, a);
        float[] tb = uv(quad, b);
        float along = u ? tb[0] - ta[0] : tb[1] - ta[1];
        float across = u ? tb[1] - ta[1] : tb[0] - ta[0];
        if (Math.abs(across) > 1e-7f || Math.abs(along) < 1e-7f) continue;
        Vector3fc pa = quad.position(a);
        Vector3fc pb = quad.position(b);
        float sign = Math.signum(along);
        float[] d = {(pb.x() - pa.x()) * sign, (pb.y() - pa.y()) * sign, (pb.z() - pa.z()) * sign};
        for (int i = 0; i < 3; i++) {
          if (Math.abs(d[i]) > 0.5f) return (d[i] > 0 ? "+" : "-") + "xyz".charAt(i);
        }
      }
    }
    return "?";
  }

  private static float[] uv(BakedQuad quad, int vertex) {
    long packed = quad.packedUV(vertex);
    return new float[] {UVPair.unpackU(packed), UVPair.unpackV(packed)};
  }
}
