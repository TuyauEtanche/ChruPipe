package com.chrupipe.features.devtests

import kotlinx.serialization.Serializable

/** One run's result.json as the runner posts it, `screenshot` being the number it will be uploaded as */
@Serializable
data class RunResult(
    val version: String = "",
    val commit: String = "",
    val set: String = "",
    val start: String = "",
    val end: String = "",
    val tests: List<TestResult>,
) {
    /** Unknown fields are already dropped; this keeps what is left short */
    fun capped() = RunResult(
        version.take(32), commit.take(64), set.take(16), start.take(32), end.take(32),
        tests.take(MAX_TESTS).map { it.capped() },
    )
}

@Serializable
data class TestResult(
    val name: String,
    val project: String = "",
    val status: String,
    val reason: String = "",
    val screenshot: Int? = null,
) {
    fun capped() = TestResult(
        name.take(300), project.take(64), status.take(32), reason.take(1000),
        screenshot?.takeIf { it in 0 until MAX_SCREENSHOTS },
    )
}

/** What is kept on disk: who posted it decides who may add its screenshots */
@Serializable
data class StoredRun(val id: String, val userId: Int, val result: RunResult)

@Serializable
data class RunSummary(
    val id: String,
    val version: String,
    val commit: String,
    val set: String,
    val start: String,
    val end: String,
    /** How many tests ended with each status */
    val counts: Map<String, Int>,
)

@Serializable
data class RunDetail(val id: String, val result: RunResult)

@Serializable
data class CreatedRun(val id: String)

/** One answer of the guided iPhone checks. `id` is made on the phone, so a resend adds no copy. */
@Serializable
data class CheckResult(
    val id: String,
    val checkId: String,
    val revision: Int,
    val outcome: String,
    val note: String = "",
    val version: String = "",
    val build: String = "",
    val browser: String = "",
    val homeScreen: Boolean = false,
    val screen: String = "",
    val start: String = "",
    val end: String = "",
    val log: String = "",
    /** The server's own id, set by the server */
    val serverId: String = "",
) {
    fun valid() = id.isNotBlank() && checkId.isNotBlank() && outcome in listOf("pass", "fail", "skip")

    fun capped() = copy(
        id = id.take(64), checkId = checkId.take(64), note = note.take(1000), version = version.take(32),
        build = build.take(64), browser = browser.take(300), screen = screen.take(32), start = start.take(32),
        end = end.take(32), log = log.takeLast(100_000), serverId = "",
    )
}

const val MAX_TESTS = 500
const val MAX_SCREENSHOTS = 10
