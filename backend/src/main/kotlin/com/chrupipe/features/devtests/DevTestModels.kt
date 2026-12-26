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

const val MAX_TESTS = 500
const val MAX_SCREENSHOTS = 10
