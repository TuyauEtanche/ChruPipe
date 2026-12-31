package com.chrupipe.connect

import com.chrupipe.routes.userId
import io.ktor.http.*
import io.ktor.server.application.*
import io.ktor.server.request.*
import io.ktor.server.response.*
import io.ktor.server.routing.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.*

@Serializable
data class SyncedValuesResponse(val revision: Long, val values: Map<String, JsonElement>)

@Serializable
data class SyncedPutResponse(val applied: Boolean, val value: JsonElement, val revision: Long)

@Serializable
data class SyncedError(val error: String, val code: String)

private const val MAX_BODY = 16 * 1024

/**
 * Values that follow the profile (see [SyncedValuesRepository]):
 *   GET /synced?profile=<id>    { revision, values }
 *   PUT /synced/{name}          { profile, value, ageMs } -> { applied, value, revision }
 *
 * `profile` is only a check, never a way to choose: rows always belong to the session's profile. A tab still
 * showing one profile after the browser signed in as another gets 409 and changes nothing. Values are never logged.
 */
fun Route.syncedValuesRoutes() {
    route("/synced") {
        get {
            val profile = call.parameters["profile"]?.toIntOrNull()
                ?: return@get call.refuse(HttpStatusCode.BadRequest, "Invalid request", "invalid_request")
            if (profile != call.userId) return@get call.wrongProfile()
            val stored = withContext(Dispatchers.IO) { SyncedValuesRepository.list(call.userId) }
            call.respond(SyncedValuesResponse(stored.revision, stored.values))
        }

        put("/{name}") {
            if ((call.request.contentLength() ?: 0L) > MAX_BODY) return@put call.tooLarge()
            val text = runCatching { call.receiveText() }.getOrNull()
                ?: return@put call.refuse(HttpStatusCode.BadRequest, "Invalid request", "invalid_request")
            if (text.length > MAX_BODY) return@put call.tooLarge()

            val body = runCatching { Json.parseToJsonElement(text) as? JsonObject }.getOrNull()
            val profile = (body?.get("profile") as? JsonPrimitive)?.takeUnless { it.isString }?.intOrNull
            val ageMs = (body?.get("ageMs") as? JsonPrimitive)?.takeUnless { it.isString }?.longOrNull
            val value = body?.get("value")
            if (profile == null || ageMs == null || value == null) {
                return@put call.refuse(HttpStatusCode.BadRequest, "Invalid request", "invalid_request")
            }
            if (profile != call.userId) return@put call.wrongProfile()
            val key = SyncedKeys[call.parameters["name"].orEmpty()]
                ?: return@put call.refuse(HttpStatusCode.NotFound, "Unknown setting", "unknown_name")
            if (value !is JsonNull) {
                if (value.toString().length > key.maxLength) return@put call.tooLarge()
                if (!key.isValid(value)) return@put call.refuse(HttpStatusCode.BadRequest, "Invalid value", "invalid_value")
            }

            val userId = call.userId
            val result = withContext(Dispatchers.IO) { SyncedValuesRepository.put(userId, key.name, value, ageMs) }
            // After the transaction: the hub reads the database while holding its lock
            if (result.changed) PlaybackHub.valuesChanged(userId)
            call.respond(SyncedPutResponse(result.applied, result.value ?: JsonNull, result.revision))
        }
    }
}

private suspend fun ApplicationCall.refuse(status: HttpStatusCode, error: String, code: String) =
    respond(status, SyncedError(error, code))

private suspend fun ApplicationCall.wrongProfile() =
    refuse(HttpStatusCode.Conflict, "Another profile is signed in now", "wrong_profile")

private suspend fun ApplicationCall.tooLarge() =
    refuse(HttpStatusCode.PayloadTooLarge, "Request too large", "body_too_large")
