package com.kitchensync360.app.ui.components

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.kitchensync360.app.model.OrderWithItems
import com.kitchensync360.app.ui.theme.KsAmberWarning
import com.kitchensync360.app.ui.theme.KsAmberText
import com.kitchensync360.app.ui.theme.KsBackground
import com.kitchensync360.app.ui.theme.KsBorderStrong
import com.kitchensync360.app.ui.theme.KsGreenPrimary
import com.kitchensync360.app.ui.theme.KsGreenText
import com.kitchensync360.app.ui.theme.KsRedDanger
import com.kitchensync360.app.ui.theme.KsRedSurface
import com.kitchensync360.app.ui.theme.KsRedText
import com.kitchensync360.app.ui.theme.KsTextMuted
import com.kitchensync360.app.ui.theme.KsTextPrimary
import com.kitchensync360.app.ui.theme.KsTextSecondary

/** Red ALLERGY ALERT box shown on tickets whose guest declared allergies. */
@Composable
fun AllergyAlertBox(summary: String, modifier: Modifier = Modifier) {
    Surface(
        modifier = modifier.fillMaxWidth(),
        shape = RoundedCornerShape(8.dp),
        color = KsRedSurface,
        border = BorderStroke(1.dp, KsRedDanger.copy(alpha = 0.65f))
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 12.dp, vertical = 9.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(3.dp)
        ) {
            Text(
                text = "⚠ ALLERGY ALERT",
                style = MaterialTheme.typography.labelMedium,
                fontWeight = FontWeight.ExtraBold,
                letterSpacing = 0.8.sp,
                color = KsRedText,
                textAlign = TextAlign.Center
            )
            Text(
                text = summary,
                style = MaterialTheme.typography.bodyMedium,
                fontWeight = FontWeight.SemiBold,
                color = KsTextPrimary,
                textAlign = TextAlign.Center
            )
        }
    }
}

/** Waiting-time tracker: Pending / Preparing / Waiting to Serve durations; the running phase is highlighted. */
@Composable
fun WaitTrackerRow(orderWithItems: OrderWithItems, nowEpochMillis: Long, modifier: Modifier = Modifier) {
    Row(modifier = modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        orderWithItems.waitPhases(nowEpochMillis).forEach { phase ->
            val accent = when {
                !phase.active -> KsTextMuted
                phase.label == "Preparing" -> KsAmberText
                phase.label == "Waiting to Serve" -> KsGreenText
                else -> KsTextSecondary
            }
            Surface(
                modifier = Modifier.weight(1f),
                shape = RoundedCornerShape(5.dp),
                color = KsBackground,
                border = if (phase.active) {
                    BorderStroke(
                        1.dp,
                        when (phase.label) {
                            "Preparing" -> KsAmberWarning
                            "Waiting to Serve" -> KsGreenPrimary
                            else -> KsBorderStrong
                        }
                    )
                } else null
            ) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 7.dp, vertical = 5.dp),
                    horizontalAlignment = Alignment.CenterHorizontally
                ) {
                    Text(
                        text = (if (phase.label == "Waiting to Serve") "To Serve" else phase.label).uppercase(),
                        style = MaterialTheme.typography.labelSmall,
                        color = accent,
                        textAlign = TextAlign.Center,
                        maxLines = 1
                    )
                    Text(
                        text = formatElapsedShort(phase.seconds),
                        style = MaterialTheme.typography.labelLarge,
                        fontWeight = FontWeight.SemiBold,
                        color = if (phase.active) KsTextPrimary else KsTextSecondary,
                        textAlign = TextAlign.Center,
                        maxLines = 1
                    )
                }
            }
        }
    }
}

/** "Estimated Ready at 1:05 PM · 6 Min Left" / "… · 25 Min Late" while the kitchen is preparing. */
@Composable
fun EstimatedReadyText(orderWithItems: OrderWithItems, nowEpochMillis: Long, modifier: Modifier = Modifier) {
    val seconds = orderWithItems.secondsUntilEstimatedReady(nowEpochMillis) ?: return
    val late = seconds < 0
    Text(
        text = "Estimated Ready at ${formatClockFriendly(orderWithItems.order.estimatedReadyAtMillis)} · " +
            formatMinutes(kotlin.math.abs(seconds)) + if (late) " Late" else " Left",
        style = MaterialTheme.typography.labelMedium,
        fontWeight = if (late) FontWeight.SemiBold else FontWeight.Normal,
        color = if (late) KsRedText else KsTextSecondary,
        textAlign = TextAlign.Center,
        modifier = modifier.fillMaxWidth()
    )
}

/** 7 Min · 1 Hr · 2 Hr 15 Min (same wording as the web dashboard). */
fun formatMinutes(totalSeconds: Long): String {
    val minutes = (totalSeconds.coerceAtLeast(0L) + 30) / 60
    if (minutes < 60) return "$minutes Min"
    val hours = minutes / 60
    val rest = minutes % 60
    return if (rest == 0L) "$hours Hr" else "$hours Hr $rest Min"
}

private val FRIENDLY_CLOCK: java.time.format.DateTimeFormatter =
    java.time.format.DateTimeFormatter.ofPattern("h:mm a")

/** Clock time without a leading zero: "1:05 PM". */
fun formatClockFriendly(epochMillis: Long?): String =
    epochMillis?.let {
        java.time.Instant.ofEpochMilli(it).atZone(java.time.ZoneId.systemDefault()).format(FRIENDLY_CLOCK)
    }.orEmpty()
