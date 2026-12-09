package mcrdump;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.LinkedHashSet;
import java.util.Set;
import net.minecraft.SharedConstants;
import net.minecraft.commands.Commands;
import net.minecraft.core.LayeredRegistryAccess;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.server.Bootstrap;
import net.minecraft.server.RegistryLayer;
import net.minecraft.server.ReloadableServerResources;
import net.minecraft.server.WorldLoader;
import net.minecraft.server.packs.repository.ServerPacksSource;
import net.minecraft.server.permissions.PermissionSet;
import net.minecraft.world.item.CreativeModeTab;
import net.minecraft.world.item.CreativeModeTabs;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.level.WorldDataConfiguration;

/**
 * Writes (to the file named by the first argument) Minecraft's creative-inventory item order as a JSON array of item ids, by running the game's own code:
 * load the vanilla data pack the way a server starts (registries, tags, item components), build every tab's
 * contents for an operator in a default world, and list each category tab's items in order, first appearance only.
 * Compiled against an unobfuscated client jar (26.1+); driven by scripts/creative-order.mjs.
 */
public final class CreativeOrder {
  private record Loaded(ReloadableServerResources resources, LayeredRegistryAccess<RegistryLayer> registries) {}

  public static void main(String[] args) throws Exception {
    SharedConstants.tryDetectVersion();
    Bootstrap.bootStrap();
    WorldLoader.InitConfig init = new WorldLoader.InitConfig(
        new WorldLoader.PackConfig(ServerPacksSource.createVanillaTrustedRepository(), WorldDataConfiguration.DEFAULT, false, true),
        Commands.CommandSelection.DEDICATED,
        PermissionSet.ALL_PERMISSIONS);
    Loaded loaded = WorldLoader.<Void, Loaded>load(
            init,
            context -> new WorldLoader.DataLoadOutput<>(null, context.datapackDimensions()),
            (resourceManager, resources, registries, cookie) -> new Loaded(resources, registries),
            Runnable::run,
            Runnable::run)
        .get();
    loaded.resources().updateComponentsAndStaticRegistryTags(); // as the server does once data is loaded
    CreativeModeTabs.tryRebuildTabContents(WorldDataConfiguration.DEFAULT.enabledFeatures(), true, loaded.registries().compositeAccess());

    Set<String> ids = new LinkedHashSet<>();
    for (CreativeModeTab tab : CreativeModeTabs.tabs()) {
      if (tab.getType() != CreativeModeTab.Type.CATEGORY) continue;
      for (ItemStack stack : tab.getDisplayItems()) ids.add(BuiltInRegistries.ITEM.getKey(stack.getItem()).toString());
    }
    StringBuilder json = new StringBuilder("[");
    for (String id : ids) json.append(json.length() > 1 ? "," : "").append('"').append(id).append('"');
    // to a file: Minecraft's logging takes over System.out and prefixes each line
    Files.writeString(Path.of(args[0]), json.append(']'), StandardCharsets.UTF_8);
    System.exit(0); // the loader leaves non-daemon worker threads behind
  }
}
