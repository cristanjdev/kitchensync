package com.kitchensync360.app.notification

import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import com.kitchensync360.app.MainActivity
import com.kitchensync360.app.R
import com.kitchensync360.app.data.KitchenSyncRepository
import com.kitchensync360.app.data.RepositorySnapshot
import com.kitchensync360.app.model.AppRole
import com.kitchensync360.app.model.ConnectionMode
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import java.io.FileDescriptor
import java.io.PrintWriter

/**
 * Keeps a signed-in waiter's live order connection running while the app is closed or the screen
 * is off, so ready-order alerts still arrive. Android only keeps network access and timers going
 * for a background app that runs a foreground service, which must show an ongoing notification.
 *
 * Started from the app's screen on a phone or a watch while a waiter is signed in, and stops
 * itself when [shouldRun] turns false, for example on sign-out. On a watch this is what keeps
 * alerts coming once the screen goes off; the repository then polls less often to save battery.
 */
class LiveAlertService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var wakeLock: PowerManager.WakeLock? = null
    private var watchingState = false
    private var shownExpired: Boolean? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // Creating the repository restores a saved sign-in and restarts sync. That matters when
        // Android recreates this service after it had to kill the app's process.
        val repository = KitchenSyncRepository.getInstance(applicationContext)
        val snapshot = repository.state.value

        // Required after startForegroundService(), even when the service is about to stop.
        if (!enterForeground(snapshot.sessionExpired) || !shouldRun(snapshot)) {
            stopSelf()
            return START_NOT_STICKY
        }
        acquireWakeLock()

        if (!watchingState) {
            watchingState = true
            scope.launch {
                repository.state
                    .map { shouldRun(it) to it.sessionExpired }
                    .distinctUntilChanged()
                    .collect { (run, expired) ->
                        if (run) showStatus(expired) else stopSelf()
                    }
            }
        }
        return START_STICKY
    }

    override fun onDestroy() {
        scope.cancel()
        wakeLock?.takeIf { it.isHeld }?.release()
        wakeLock = null
        super.onDestroy()
    }

    /** `adb shell dumpsys activity service com.kitchensync360.app/.notification.LiveAlertService` */
    override fun dump(fd: FileDescriptor?, writer: PrintWriter, args: Array<out String>?) {
        val s = KitchenSyncRepository.getInstance(applicationContext).state.value
        val syncAgeSeconds = (System.currentTimeMillis() - s.lastSyncedAtEpochMillis) / 1000
        writer.println("LiveAlertService shouldRun=${shouldRun(s)} role=${s.currentUser?.role} mode=${s.connectionMode}")
        writer.println("  syncStatus=${s.syncStatus} sessionExpired=${s.sessionExpired} lastSyncAgeSeconds=$syncAgeSeconds")
        writer.println("  activeOrders=${s.orders.size} wakeLockHeld=${wakeLock?.isHeld == true}")
    }

    private fun enterForeground(expired: Boolean): Boolean {
        ensureChannel()
        val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
        } else {
            0
        }
        return try {
            ServiceCompat.startForeground(this, NOTIFICATION_ID, buildNotification(expired), type)
            shownExpired = expired
            true
        } catch (e: RuntimeException) {
            // Android 12+ refuses when the app is in the background, e.g. a restart after the
            // system killed the process. Alerts resume the next time the app is opened.
            Log.w(TAG, "Live alerts could not enter the foreground: ${e.javaClass.simpleName}")
            false
        }
    }

    private fun showStatus(expired: Boolean) {
        if (expired == shownExpired) return
        shownExpired = expired
        try {
            getSystemService(NotificationManager::class.java)
                .notify(NOTIFICATION_ID, buildNotification(expired))
        } catch (_: SecurityException) {
            // Notification permission revoked; the service notification just stays as it was.
        }
    }

    private fun buildNotification(expired: Boolean): Notification {
        val openApp = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val title = if (expired) "Not Receiving Alerts" else "Order Alerts On"
        // Short enough to fit the collapsed notification on one line.
        val text = if (expired) "Session expired. Sign in again." else "Works even with the app closed."
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_kitchensync)
            .setContentTitle(title)
            .setContentText(text)
            .setContentIntent(openApp)
            .setOngoing(true)
            .setSilent(true)
            .setShowWhen(false)
            // Stays on this device: a phone's order alerts reach a paired watch, this status should not.
            .setLocalOnly(true)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .build()
    }

    private fun ensureChannel() {
        val manager = getSystemService(NotificationManager::class.java)
        if (manager.getNotificationChannel(CHANNEL_ID) != null) return
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL_ID, "Background Connection", NotificationManager.IMPORTANCE_LOW).apply {
                description = "Shown while order alerts stay on with the app closed."
                setShowBadge(false)
            }
        )
    }

    // Held for the whole shift: polls and realtime heartbeats stall if the CPU sleeps with the
    // screen off. Released in onDestroy, and by Android if the process dies.
    @SuppressLint("WakelockTimeout")
    private fun acquireWakeLock() {
        if (wakeLock?.isHeld == true) return
        val powerManager = getSystemService(PowerManager::class.java)
        wakeLock = powerManager.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "KitchenSync360:LiveAlerts").apply {
            setReferenceCounted(false)
            acquire()
        }
    }

    companion object {
        private const val TAG = "KitchenSync360"
        private const val CHANNEL_ID = "kitchensync360_live_alerts_v1"
        private const val NOTIFICATION_ID = 3601

        /** A waiter signed in to the cloud with alerts allowed: the only case alerts can arrive. */
        fun shouldRun(snapshot: RepositorySnapshot): Boolean =
            snapshot.currentUser?.appRole == AppRole.WAITER &&
                snapshot.connectionMode == ConnectionMode.SUPABASE_CLOUD &&
                snapshot.notificationsEnabledOnDevice &&
                snapshot.notificationPermissionGranted

        /** Call while the app is on screen: Android 12+ refuses to start it from the background. */
        fun start(context: Context) {
            runCatching {
                ContextCompat.startForegroundService(context, Intent(context, LiveAlertService::class.java))
            }.onFailure { Log.w(TAG, "Live alerts not started: ${it.javaClass.simpleName}") }
        }

        fun stop(context: Context) {
            context.stopService(Intent(context, LiveAlertService::class.java))
        }
    }
}
