package com.kitchensync360.app

import com.kitchensync360.app.data.RepositorySnapshot
import com.kitchensync360.app.model.AppRole
import com.kitchensync360.app.model.ConnectionMode
import com.kitchensync360.app.model.UserProfileDto
import com.kitchensync360.app.notification.LiveAlertService
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LiveAlertServiceTest {
    private fun user(role: AppRole) = UserProfileDto(id = "user-1", email = "staff@example.com", role = role.id)

    private val waiterInCloud = RepositorySnapshot(
        currentUser = user(AppRole.WAITER),
        connectionMode = ConnectionMode.SUPABASE_CLOUD
    )

    @Test
    fun `runs for a waiter signed in to the cloud with alerts allowed`() {
        assertTrue(LiveAlertService.shouldRun(waiterInCloud))
    }

    @Test
    fun `keeps running while the session is expired so its notification can say so`() {
        assertTrue(LiveAlertService.shouldRun(waiterInCloud.copy(sessionExpired = true)))
    }

    @Test
    fun `does not run signed out, for other roles, offline, or when alerts cannot be shown`() {
        assertFalse(LiveAlertService.shouldRun(waiterInCloud.copy(currentUser = null)))
        assertFalse(LiveAlertService.shouldRun(waiterInCloud.copy(currentUser = user(AppRole.KITCHEN))))
        assertFalse(LiveAlertService.shouldRun(waiterInCloud.copy(currentUser = user(AppRole.CONTROLLER))))
        assertFalse(LiveAlertService.shouldRun(waiterInCloud.copy(connectionMode = ConnectionMode.LOCAL_DEMO)))
        assertFalse(LiveAlertService.shouldRun(waiterInCloud.copy(notificationPermissionGranted = false)))
        assertFalse(LiveAlertService.shouldRun(waiterInCloud.copy(notificationsEnabledOnDevice = false)))
    }
}
