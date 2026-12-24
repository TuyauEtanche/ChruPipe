plugins {
    kotlin("jvm") version "2.0.0"
    kotlin("plugin.serialization") version "2.0.0"
    id("io.ktor.plugin") version "2.3.12"
    application
}

group = "com.chrupipe"
<<<<<<< HEAD
version = "2.54.0" // keep in step with frontend/package.json

// The running server names its version to Podcast Index (User-Agent)
tasks.processResources {
    val appVersion = project.version.toString()
    inputs.property("version", appVersion)
    filesMatching("version.properties") { expand("version" to appVersion) }
}
=======
version = "2.53.0" // keep in step with frontend/package.json
>>>>>>> c655e097f92075249cebe571853af35d433eaa63

application {
    mainClass = "com.chrupipe.ApplicationKt"
}

tasks.named<JavaExec>("run") {
    systemProperty("io.ktor.development", "true")
}

ktor {
    fatJar {
        archiveFileName.set("app.jar")
    }
}

repositories {
    mavenCentral()
    maven { url = uri("https://jitpack.io") }
}

val ktorVersion = "2.3.12"
val exposedVersion = "0.50.1"
val kotlinVersion = "2.0.0"

dependencies {
    // Ktor server
    implementation("io.ktor:ktor-server-core:$ktorVersion")
    implementation("io.ktor:ktor-server-netty:$ktorVersion")
    implementation("io.ktor:ktor-server-content-negotiation:$ktorVersion")
    implementation("io.ktor:ktor-server-cors:$ktorVersion")
    implementation("io.ktor:ktor-server-call-logging:$ktorVersion")
    implementation("io.ktor:ktor-server-status-pages:$ktorVersion")
    implementation("io.ktor:ktor-server-partial-content:$ktorVersion") // Range requests for local playback
    implementation("io.ktor:ktor-server-swagger:$ktorVersion")
    implementation("io.ktor:ktor-server-openapi:$ktorVersion")

    // Ktor client (for download streaming)
    implementation("io.ktor:ktor-client-core:$ktorVersion")
    implementation("io.ktor:ktor-client-cio:$ktorVersion")
    // Proxy engine: lets /proxy pin the connect address (DNS rebinding) and check the peer; CIO stays for downloads and archive
    implementation("io.ktor:ktor-client-okhttp:$ktorVersion")

    // Serialization
    implementation("io.ktor:ktor-serialization-kotlinx-json:$ktorVersion")
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.6.3")

    // NewPipeExtractor — the core library
    implementation("com.github.TeamNewPipe:NewPipeExtractor:v0.27.1")

    // Database — Exposed ORM + SQLite
    implementation("org.jetbrains.exposed:exposed-core:$exposedVersion")
    implementation("org.jetbrains.exposed:exposed-dao:$exposedVersion")
    implementation("org.jetbrains.exposed:exposed-jdbc:$exposedVersion")
    implementation("org.jetbrains.exposed:exposed-java-time:$exposedVersion")
    implementation("org.xerial:sqlite-jdbc:3.45.3.0")

    // Coroutines
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-core:1.8.1")

    // Logging
    implementation("ch.qos.logback:logback-classic:1.5.6")
    implementation("io.github.cdimascio:dotenv-kotlin:6.4.1")

    // Testing
    testImplementation("io.ktor:ktor-server-test-host:$ktorVersion")
    testImplementation("org.jetbrains.kotlin:kotlin-test:$kotlinVersion")
}

kotlin {
    jvmToolchain(22)
}

// Tests never touch real folders: downloads and app data go under build/
tasks.test {
    environment("DOWNLOADS_DIR", layout.buildDirectory.dir("test-downloads").get().asFile.absolutePath)
    environment("DATA_DIR", layout.buildDirectory.dir("test-data").get().asFile.absolutePath)
    // CI shows only a file and line otherwise: print the message and stack trace of a failed test
    testLogging { exceptionFormat = org.gradle.api.tasks.testing.logging.TestExceptionFormat.FULL }
}
