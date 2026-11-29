package com.chrupipe

import com.chrupipe.database.repositories.UserRepository
import com.chrupipe.util.PasswordPolicy
import io.ktor.client.request.*
import io.ktor.http.*
import kotlinx.serialization.json.*
import kotlin.test.*

class PasswordPolicyTest {

    private fun ok(password: String, user: String = "Sam") = PasswordPolicy.problems(password, user).isEmpty()

    @Test
    fun `strong passwords pass`() {
        assertTrue(ok("Correct-Horse-42"))
        assertTrue(ok("Green Valley 63x"))
        assertTrue(ok("tuyau!Etanche#Pipe9", "Tuyau2"))
    }

    @Test
    fun `weak passwords are refused`() {
        val weak = listOf(
            "Ab1!xyz",                 // too short
            "lowercaseonly42",         // only 2 kinds
            "ALLUPPERCASE!!",          // only 2 kinds
            "Password123!",            // common word dressed up
            "Sunshine2026!!",          // common word dressed up
            "Sam-Is-Great-77",         // contains the profile name
            "Goood-Paaaas-9",          // repeated characters
            "Qwer-Strong-77",          // keyboard run
            "Strong-Pass-1234",        // number run
            "x".repeat(257) + "A1!",   // too long
        )
        for (p in weak) assertFalse(ok(p), p)
    }

    @Test
    fun `weak passwords are refused when setting one`() = withApi {
        val response = person().postJson("/auth/setup", """{"username":"Admin","password":"password123"}""")
        assertEquals(HttpStatusCode.BadRequest, response.status)
        assertTrue("12" in response.json().jsonObject["error"]!!.jsonPrimitive.content)

        val admin = person()
        admin.postJson("/auth/setup", """{"username":"Admin","password":"$ADMIN_PASSWORD"}""")
        assertEquals(HttpStatusCode.BadRequest, admin.postJson("/users", """{"username":"Sam","password":"Password123!"}""").status)
        assertEquals(HttpStatusCode.BadRequest, admin.postJson("/auth/password",
            """{"currentPassword":"$ADMIN_PASSWORD","newPassword":"qwertyuiop12"}""").status)
        assertEquals(HttpStatusCode.BadRequest, admin.postJson("/auth/password",
            """{"currentPassword":"$ADMIN_PASSWORD","newPassword":"$ADMIN_PASSWORD"}""").status, "must differ from the current one")
    }

    @Test
    fun `profiles made by an admin choose their own password before using the app`() = withApi {
        val admin = person()
        admin.postJson("/auth/setup", """{"username":"Admin","password":"$ADMIN_PASSWORD"}""")
        admin.postJson("/users", """{"username":"Sam","password":"$TEMP_PASSWORD"}""")

        val sam = person()
        val login = sam.postJson("/auth/login", """{"username":"Sam","password":"$TEMP_PASSWORD"}""")
        assertTrue(login.json().jsonObject["passwordChangeRequired"]!!.jsonPrimitive.boolean)
        assertEquals(HttpStatusCode.Forbidden, sam.get("/subscriptions").status)
        assertEquals(HttpStatusCode.Forbidden, sam.get("/proxy?url=https://example.com").status)
        assertEquals(HttpStatusCode.OK, sam.get("/auth/status").status)

        sam.postJson("/auth/password", """{"currentPassword":"$TEMP_PASSWORD","newPassword":"$OWN_PASSWORD"}""")
        assertEquals(HttpStatusCode.OK, sam.get("/subscriptions").status)
        assertFalse(sam.get("/auth/status").json().jsonObject["user"]!!.jsonObject["passwordChangeRequired"]!!.jsonPrimitive.boolean)
    }

    @Test
    fun `older weak passwords still sign in but must be changed`() = withApi {
        // As if created before the rules existed
        UserRepository.create("Legacy", "password123", isAdmin = true, canDownload = true)
        val legacy = person()
        val login = legacy.postJson("/auth/login", """{"username":"Legacy","password":"password123"}""")
        assertEquals(HttpStatusCode.OK, login.status)
        assertTrue(login.json().jsonObject["passwordChangeRequired"]!!.jsonPrimitive.boolean)
        assertEquals(HttpStatusCode.Forbidden, legacy.get("/users").status)
        legacy.postJson("/auth/password", """{"currentPassword":"password123","newPassword":"$OWN_PASSWORD"}""")
        assertEquals(HttpStatusCode.OK, legacy.get("/users").status)
    }
}
