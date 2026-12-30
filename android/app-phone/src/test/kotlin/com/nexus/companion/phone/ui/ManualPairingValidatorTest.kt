package com.nexus.companion.phone.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ManualPairingValidatorTest {
    private val validFp = "a".repeat(64)

    @Test
    fun acceptsValidInputAndNormalizesFingerprintAndName() {
        val form = ManualPairingForm(
            host = "  127.0.0.1 ",
            portText = "48731",
            fingerprint = "SHA256:${"A".repeat(64).chunked(2).joinToString(":")}",
            pairingCode = "042198",
            displayName = "  Galaxy A14  ",
        )
        val ok = (ManualPairingValidator.validate(form) as ManualPairingValidator.Result.Ok).value
        assertEquals("127.0.0.1", ok.host)
        assertEquals(48731, ok.port)
        assertEquals(validFp, ok.normalizedFingerprint)
        assertEquals("042198", ok.pairingCode)
        assertEquals("Galaxy A14", ok.displayName)
    }

    @Test
    fun rejectsInvalidHostPortFingerprintCodeAndDisplayName() {
        val base = ManualPairingForm(
            host = "127.0.0.1",
            portText = "48731",
            fingerprint = validFp,
            pairingCode = "123456",
            displayName = "SM-A146B",
        )
        val invalidForms = listOf(
            base.copy(host = ""),
            base.copy(host = "127.0.0.1/path"),
            base.copy(portText = "0"),
            base.copy(portText = "70000"),
            base.copy(portText = "abc"),
            base.copy(fingerprint = "short"),
            base.copy(fingerprint = "g".repeat(64)),
            base.copy(pairingCode = "12345"),
            base.copy(pairingCode = "12ab56"),
            base.copy(pairingCode = ""),
            base.copy(displayName = "   "),
            base.copy(displayName = "a".repeat(61)),
            base.copy(displayName = "Phone\nName"),
        )
        for (form in invalidForms) {
            assertTrue(
                "Expected invalid result for $form",
                ManualPairingValidator.validate(form) is ManualPairingValidator.Result.Invalid,
            )
        }
    }

    @Test
    fun formatsFingerprintGroupedAndKeepsApprovalObjectFreeOfPairingCode() {
        val grouped = ManualPairingValidator.formatFingerprintGrouped(validFp)
        assertEquals("AAAA ".repeat(15) + "AAAA", grouped)

        // PendingPairingApproval must never carry the one-time pairing code.
        val fields = PendingPairingApproval::class.java.declaredFields.map { it.name.lowercase() }
        assertFalse(fields.any { it.contains("code") || it.contains("token") || it.contains("secret") })

        // Clearing pairing code preserves non-sensitive form fields across state updates.
        val initial = CompanionUiState(
            route = AppRoute.PAIRING,
            pairingForm = ManualPairingForm(
                host = "127.0.0.1",
                portText = "48731",
                fingerprint = validFp,
                pairingCode = "654321",
                displayName = "SM-A146B",
            ),
        )
        val cleared = initial.copy(
            pairingForm = initial.pairingForm.copy(pairingCode = ""),
            pendingApproval = null,
            pairingStatus = PairingUiStatus.Submitting,
        )
        assertEquals("", cleared.pairingForm.pairingCode)
        assertEquals("127.0.0.1", cleared.pairingForm.host)
        assertNull(cleared.pendingApproval)
        assertEquals(AppRoute.DASHBOARD, cleared.copy(route = AppRoute.DASHBOARD).route)
        assertEquals(4, AppRoute.entries.size)
    }
}
