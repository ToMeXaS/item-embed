package mcrdump;

import java.io.PrintStream;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Runs Minecraft's own model-layer functions, bakes them exactly as the game does (LayerDefinition.bakeRoot) and
 * prints every part's pose and finished polygons (vertex positions in pixels, UVs 0-1, normals) as JSON, so the
 * renderer never has to re-derive Minecraft's box unwrap. Driven by scripts/entity-models.mjs, which resolves the
 * obfuscated names from Mojang's mappings and passes them in a "key=value" file:
 *
 *   type.<Type>=<obf class>               LayerDefinition, MeshDefinition
 *   method.<Type>.<method>=<obf method>   LayerDefinition.create, LayerDefinition.bakeRoot
 *   field.<Type>.<field>=<obf field>      ModelPart.x, ModelPart$Polygon.vertices, ...
 *   model.<name>=<obf class> <obf method> [true|false] [texWidth texHeight]
 *
 * A boolean is passed to one-argument factories (banner: standing); a texture size is needed for factories that
 * return a bare MeshDefinition (the game pairs those with a size in LayerDefinitions).
 */
public final class Dump {
  private static Map<String, String> cfg;

  public static void main(String[] args) throws Exception {
    cfg = new LinkedHashMap<>();
    for (String line : Files.readAllLines(Path.of(args[0]), StandardCharsets.UTF_8)) {
      int eq = line.indexOf('=');
      if (eq > 0) cfg.put(line.substring(0, eq).trim(), line.substring(eq + 1).trim());
    }
    Class<?> layerType = Class.forName(cfg.get("type.LayerDefinition"));
    Class<?> meshType = Class.forName(cfg.get("type.MeshDefinition"));
    StringBuilder json = new StringBuilder("{\n");
    boolean first = true;
    for (var e : cfg.entrySet()) {
      if (!e.getKey().startsWith("model.")) continue;
      String[] spec = e.getValue().split("\\s+");
      boolean hasFlag = spec.length > 2 && (spec[2].equals("true") || spec[2].equals("false"));
      Object result = null;
      for (Method m : Class.forName(spec[0]).getDeclaredMethods()) {
        if (!m.getName().equals(spec[1]) || !Modifier.isStatic(m.getModifiers()) || m.getParameterCount() != (hasFlag ? 1 : 0)) continue;
        if (m.getReturnType() != layerType && m.getReturnType() != meshType) continue;
        m.setAccessible(true);
        result = hasFlag ? m.invoke(null, Boolean.parseBoolean(spec[2])) : m.invoke(null);
        break;
      }
      if (result == null) throw new IllegalStateException("no layer factory " + e.getValue());
      if (result.getClass() == meshType) {
        int at = hasFlag ? 3 : 2;
        result = staticCall(layerType, "LayerDefinition.create", result, Integer.parseInt(spec[at]), Integer.parseInt(spec[at + 1]));
      }
      Object material = get(result, "LayerDefinition.material");
      Object root = call(result, "LayerDefinition.bakeRoot");
      if (!first) json.append(",\n");
      first = false;
      json.append("  \"").append(e.getKey().substring(6)).append("\": {\"texture\": [")
          .append(get(material, "MaterialDefinition.xTexSize")).append(", ").append(get(material, "MaterialDefinition.yTexSize"))
          .append("], \"root\": ");
      part(root, json);
      json.append("}");
    }
    json.append("\n}\n");
    new PrintStream(System.out, true, StandardCharsets.UTF_8).print(json);
  }

  private static void part(Object part, StringBuilder json) throws Exception {
    json.append("{\"pose\": [");
    String[] pf = { "x", "y", "z", "xRot", "yRot", "zRot", "xScale", "yScale", "zScale" };
    for (int i = 0; i < pf.length; i++) json.append(i > 0 ? ", " : "").append(num(get(part, "ModelPart." + pf[i])));
    json.append("], \"polygons\": [");
    boolean firstPoly = true;
    for (Object cube : (List<?>) get(part, "ModelPart.cubes")) {
      for (Object poly : (Object[]) get(cube, "ModelPart$Cube.polygons")) {
        json.append(firstPoly ? "" : ", ").append("{\"v\": [");
        firstPoly = false;
        boolean firstVertex = true;
        for (Object v : (Object[]) get(poly, "ModelPart$Polygon.vertices")) {
          json.append(firstVertex ? "" : ", ").append('[')
              .append(num(get(v, "ModelPart$Vertex.x"))).append(", ").append(num(get(v, "ModelPart$Vertex.y"))).append(", ")
              .append(num(get(v, "ModelPart$Vertex.z"))).append(", ").append(num(get(v, "ModelPart$Vertex.u"))).append(", ")
              .append(num(get(v, "ModelPart$Vertex.v"))).append(']');
          firstVertex = false;
        }
        json.append("], \"n\": ").append(vec(get(poly, "ModelPart$Polygon.normal"))).append('}');
      }
    }
    json.append("], \"children\": {");
    boolean firstChild = true;
    for (var c : ((Map<?, ?>) get(part, "ModelPart.children")).entrySet()) {
      json.append(firstChild ? "" : ", ").append('"').append(c.getKey()).append("\": ");
      firstChild = false;
      part(c.getValue(), json);
    }
    json.append("}}");
  }

  private static String vec(Object v) throws Exception {
    Class<?> k = Class.forName("org.joml.Vector3fc");
    return "[" + num(k.getMethod("x").invoke(v)) + ", " + num(k.getMethod("y").invoke(v)) + ", " + num(k.getMethod("z").invoke(v)) + "]";
  }

  private static String num(Object n) {
    double d = ((Number) n).doubleValue();
    if (d == Math.rint(d) && Math.abs(d) < 1e9) return Long.toString((long) d);
    return Float.toString(((Number) n).floatValue());
  }

  private static Object get(Object o, String key) throws Exception {
    String name = cfg.get("field." + key);
    if (name == null) throw new IllegalStateException("no mapping for field " + key);
    for (Class<?> k = o.getClass(); k != null; k = k.getSuperclass()) {
      try {
        Field f = k.getDeclaredField(name);
        f.setAccessible(true);
        return f.get(o);
      } catch (NoSuchFieldException ignored) {
        // look in the superclass
      }
    }
    throw new IllegalStateException("no field " + name + " (" + key + ") on " + o.getClass().getName());
  }

  private static Object call(Object o, String key) throws Exception {
    Method m = o.getClass().getDeclaredMethod(cfg.get("method." + key));
    m.setAccessible(true);
    return m.invoke(o);
  }

  private static Object staticCall(Class<?> owner, String key, Object... args) throws Exception {
    for (Method m : owner.getDeclaredMethods()) {
      if (m.getName().equals(cfg.get("method." + key)) && Modifier.isStatic(m.getModifiers()) && m.getParameterCount() == args.length) {
        m.setAccessible(true);
        return m.invoke(null, args);
      }
    }
    throw new IllegalStateException("no static " + key);
  }
}
