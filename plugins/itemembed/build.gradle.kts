plugins {
    kotlin("jvm") version "2.5.0"
}

group = "lt.tomexas"
version = "0.1.0"

repositories {
    mavenCentral()
    maven("https://repo.papermc.io/repository/maven-public/")
    maven("https://repo.nexomc.com/releases/")
}

dependencies {
    // 26.3 stable: the test server stays on 26.3 until FAWE/WorldGuard support 26.4 (api-version 26.3 also loads on 26.4)
    compileOnly("io.papermc.paper:paper-api:26.3.build.221-stable")
    compileOnly("com.nexomc:nexo:1.30.2") { isTransitive = false }
    // Nexo bundles creative (its pack model) unrelocated; NexoPack hands out its types
    compileOnly("team.unnamed:creative-api:1.15.3")
    testImplementation(kotlin("test"))
    testImplementation("org.junit.jupiter:junit-jupiter:5.13.4")
    testRuntimeOnly("org.junit.platform:junit-platform-launcher")
}

kotlin {
    jvmToolchain(25)
}

tasks.test {
    useJUnitPlatform()
    // the integration test talks to a running API; it is skipped unless ITEMEMBED_IT_API is set
    environment("ITEMEMBED_IT_API", System.getenv("ITEMEMBED_IT_API") ?: "")
}

tasks.processResources {
    filesMatching("plugin.yml") { expand("version" to project.version) }
}

tasks.jar {
    archiveFileName.set("ItemEmbed-${project.version}.jar")
}

/** Copies the built plugin into the local Paper 26.3 test server. */
val deploy by tasks.registering(Copy::class) {
    dependsOn(tasks.jar)
    // the server folder holds files it keeps locked (e.g. LuckPerms' database) while running
    doNotTrackState("copies into a live server folder")
    from(tasks.jar.flatMap { it.archiveFile })
    into(providers.gradleProperty("serverPlugins").orElse("C:/Users/TomasPC/Documents/MinecraftServers/Paper 26.3/plugins"))
}
