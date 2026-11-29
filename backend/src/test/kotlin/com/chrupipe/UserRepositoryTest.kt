package com.chrupipe

import com.chrupipe.database.repositories.UserRepository
import kotlin.test.*

class UserRepositoryTest {
    @Test
    fun `password hashes verify and are salted`() {
        val a = UserRepository.hashPassword("correct horse")
        val b = UserRepository.hashPassword("correct horse")
        assertNotEquals(a, b, "same password should hash differently (salt)")
        assertTrue(UserRepository.verifyPassword("correct horse", a))
        assertFalse(UserRepository.verifyPassword("wrong horse", a))
        assertFalse(UserRepository.verifyPassword("correct horse", "not-a-hash"))
    }
}
