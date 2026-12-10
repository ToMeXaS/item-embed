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
    // Paper 26.4 has only alpha builds so far; plugin.yml's api-version stays 26.3 (a minimum), so the jar loads on both
    compileOnly("io.papermc.paper:paper-api:26.4.build.58-alpha")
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

/** Copies the built plugin into the local Paper test server (still 26.3 on the original dev machine). */
val deploy by tasks.registering(Copy::class) {
    dependsOn(tasks.jar)
    // the server folder holds files it keeps locked (e.g. LuckPerms' database) while running
    doNotTrackState("copies into a live server folder")
    from(tasks.jar.flatMap { it.archiveFile })
    into(providers.gradleProperty("serverPlugins").orElse("C:/Users/TomasPC/Documents/MinecraftServers/Paper 26.3/plugins"))
}
