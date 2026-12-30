package com.nexus.companion.phone.capabilities

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class PhoneAppNameResolverTest {
    @Test
    fun resolvesKnownFriendlyAppsAndValidPackageIds() {
        val yt = PhoneAppNameResolver.resolve("  YouTube  ") as PhoneAppNameResolver.Resolution.Ok
        assertEquals("com.google.android.youtube", yt.packageName)

        val pkg = PhoneAppNameResolver.resolve("com.example.myapp") as PhoneAppNameResolver.Resolution.Ok
        assertEquals("com.example.myapp", pkg.packageName)
    }

    @Test
    fun rejectsEmptyQuotesControlShellAndInvalidIdentifiers() {
        val invalid = listOf(
            "",
            "   ",
            "youtube; rm -rf /",
            "you'tube",
            "you\"tube",
            "com.example\n.bad",
            "notapackage",
            "123.bad.pkg",
            "a".repeat(101),
        )
        for (input in invalid) {
            assertTrue(
                "Expected rejection for '$input'",
                PhoneAppNameResolver.resolve(input) is PhoneAppNameResolver.Resolution.Invalid,
            )
        }
    }
}
