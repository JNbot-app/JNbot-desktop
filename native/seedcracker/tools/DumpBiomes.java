import net.minecraft.SharedConstants;
import net.minecraft.server.Bootstrap;
import net.minecraft.world.level.biome.*;
public class DumpBiomes {
  static String p(Climate.Parameter x) { return x.min() + "," + x.max(); }
  public static void main(String[] a) {
    SharedConstants.tryDetectVersion(); Bootstrap.bootStrap();
    MultiNoiseBiomeSourceParameterList.knownPresets().get(MultiNoiseBiomeSourceParameterList.Preset.OVERWORLD).values().forEach(pair -> {
      Climate.ParameterPoint pt = pair.getFirst();
      System.out.println(pair.getSecond().identifier().getPath() + "," + p(pt.temperature()) + "," + p(pt.humidity()) + "," + p(pt.continentalness()) + "," + p(pt.erosion()) + "," + p(pt.depth()) + "," + p(pt.weirdness()) + "," + pt.offset());
    });
  }
}
