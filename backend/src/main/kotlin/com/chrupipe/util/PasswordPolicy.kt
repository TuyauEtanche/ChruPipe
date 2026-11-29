package com.chrupipe.util

/**
 * Password rules, checked whenever a password is set or changed (and at
 * sign-in, to ask people with an older, weaker password to pick a new one).
 * The frontend shows the same rules as a checklist (src/utils/password.ts).
 *
 *  - 12 to 256 characters
 *  - at least 3 of: lowercase, uppercase, digit, symbol
 *  - doesn't contain the profile name
 *  - isn't a common password, even with digits/symbols added around it
 *    ("Password123!" counts as "password")
 *  - no runs like "aaaa", "1234", "abcd" or "qwer"
 */
object PasswordPolicy {
    const val MIN_LENGTH = 12
    const val MAX_LENGTH = 256

    private val common = setOf(
        "password", "passw0rd", "qwerty", "qwertyuiop", "azerty", "letmein", "welcome", "admin", "administrator",
        "iloveyou", "monkey", "dragon", "football", "baseball", "soccer", "hockey", "sunshine", "princess",
        "shadow", "master", "superman", "batman", "trustno1", "starwars", "whatever", "freedom", "secret",
        "abc123", "login", "changeme", "default", "guest", "hello", "summer", "winter", "spring", "autumn",
        "chrupipe", "youtube", "newpipe", "google", "apple", "samsung", "computer", "internet", "family",
        "michael", "jennifer", "jordan", "hunter", "ranger", "buster", "thomas", "tigger", "charlie",
        "pokemon", "minecraft", "fortnite", "roblox", "canada", "toronto", "maple", "cheese", "pepper",
        "flower", "lovely", "purple", "orange", "banana", "chocolate", "cookie", "killer", "ninja",
        "mustang", "harley", "zaq1zaq1", "1q2w3e4r", "q1w2e3r4", "asdfghjkl", "zxcvbnm", "passwort",
        "motdepasse", "contrasena", "senha", "bonjour", "soleil", "doudou", "loulou", "chouchou",
    )

    private val sequences = listOf(
        "0123456789", "9876543210", "abcdefghijklmnopqrstuvwxyz", "zyxwvutsrqponmlkjihgfedcba",
        "qwertyuiop", "asdfghjkl", "zxcvbnm", "azertyuiop", "qsdfghjklm", "wxcvbn",
    )

    /** Problems with [password], in plain words; empty means it's acceptable */
    fun problems(password: String, username: String): List<String> {
        val issues = mutableListOf<String>()
        if (password.length < MIN_LENGTH) issues += "Use at least $MIN_LENGTH characters"
        if (password.length > MAX_LENGTH) issues += "Use at most $MAX_LENGTH characters"

        val kinds = listOf(
            password.any(Char::isLowerCase),
            password.any(Char::isUpperCase),
            password.any(Char::isDigit),
            password.any { !it.isLetterOrDigit() },
        ).count { it }
        if (kinds < 3) issues += "Mix at least 3 of: lowercase, uppercase, numbers, symbols"

        val lower = password.lowercase()
        val name = username.trim().lowercase()
        if (name.length >= 3 && lower.contains(name)) issues += "Don't include your profile name"

        val core = lower.trim { !it.isLetter() }
        if (lower in common || core in common || common.any { it.length >= 6 && core.contains(it) && core.length <= it.length + 3 }) {
            issues += "Too common; pick something less guessable"
        }

        if (Regex("(.)\\1{3,}").containsMatchIn(password)) issues += "Avoid repeating a character 4 times in a row"
        if (hasSequence(lower)) issues += "Avoid runs like 1234, abcd or qwer"
        return issues
    }

    private fun hasSequence(lower: String): Boolean {
        if (lower.length < 4) return false
        return (0..lower.length - 4).any { i ->
            val chunk = lower.substring(i, i + 4)
            sequences.any { it.contains(chunk) }
        }
    }
}
