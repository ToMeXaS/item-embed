package mcrdump;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import net.minecraft.SharedConstants;
import net.minecraft.commands.Commands;
import net.minecraft.core.LayeredRegistryAccess;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.core.registries.Registries;
import net.minecraft.server.Bootstrap;
import net.minecraft.server.RegistryLayer;
import net.minecraft.server.ReloadableServerResources;
import net.minecraft.server.WorldLoader;
import net.minecraft.server.packs.repository.ServerPacksSource;
import net.minecraft.server.permissions.PermissionSet;
import net.minecraft.world.item.BlockItem;
import net.minecraft.world.item.Item;
import net.minecraft.world.level.WorldDataConfiguration;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.block.state.properties.BlockStateProperties;
import net.minecraft.world.level.block.state.properties.Property;

/** Writes (to args[0]) every BlockItem's block, default state and tallness, and every painting variant's size. */
public final class BlockData {
  private record Loaded(ReloadableServerResources resources, LayeredRegistryAccess<RegistryLayer> registries) {}

  public static void main(String[] args) throws Exception {
    SharedConstants.tryDetectVersion();
    Bootstrap.bootStrap();
    WorldLoader.InitConfig init = new WorldLoader.InitConfig(
        new WorldLoader.PackConfig(ServerPacksSource.createVanillaTrustedRepository(), WorldDataConfiguration.DEFAULT, false, true),
        Commands.CommandSelection.DEDICATED, PermissionSet.ALL_PERMISSIONS);
    Loaded loaded = WorldLoader.<Void, Loaded>load(init,
        context -> new WorldLoader.DataLoadOutput<>(null, context.datapackDimensions()),
        (rm, resources, registries, cookie) -> new Loaded(resources, registries), Runnable::run, Runnable::run).get();

    StringBuilder json = new StringBuilder("{\"items\":{");
    boolean first = true;
    for (Item item : BuiltInRegistries.ITEM) {
      if (!(item instanceof BlockItem bi)) continue;
      BlockState state = bi.getBlock().defaultBlockState();
      json.append(first ? "" : ",").append('"').append(BuiltInRegistries.ITEM.getKey(item)).append("\":{\"block\":\"")
          .append(BuiltInRegistries.BLOCK.getKey(bi.getBlock())).append("\",\"state\":{");
      boolean firstProp = true;
      for (Property<?> p : state.getProperties()) {
        json.append(firstProp ? "" : ",").append('"').append(p.getName()).append("\":\"").append(name(state, p)).append('"');
        firstProp = false;
      }
      json.append("},\"tall\":").append(state.hasProperty(BlockStateProperties.DOUBLE_BLOCK_HALF)).append('}');
      first = false;
    }
    json.append("},\"paintings\":{");
    first = true;
    var paintings = loaded.registries().compositeAccess().lookupOrThrow(Registries.PAINTING_VARIANT);
    for (var entry : paintings.listElements().toList()) {
      json.append(first ? "" : ",").append('"').append(entry.key().identifier()).append("\":[")
          .append(entry.value().width()).append(',').append(entry.value().height()).append(']');
      first = false;
    }
    Files.writeString(Path.of(args[0]), json.append("}}"), StandardCharsets.UTF_8);
    System.exit(0);
  }

  private static <T extends Comparable<T>> String name(BlockState s, Property<T> p) { return p.getName(s.getValue(p)); }
}
