package com.kitchensync360.app.ui.screens

import com.kitchensync360.app.ui.theme.KsRedText
import com.kitchensync360.app.ui.theme.KsRedSurface
import com.kitchensync360.app.ui.theme.KsRedDanger
import androidx.compose.runtime.mutableStateOf
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.kitchensync360.app.data.RepositorySnapshot
import com.kitchensync360.app.model.ItemStatus
import com.kitchensync360.app.model.KitchenStatus
import com.kitchensync360.app.model.OrderItemDto
import com.kitchensync360.app.model.OrderStatus
import com.kitchensync360.app.model.OrderWithItems
import com.kitchensync360.app.model.StationSummaryState
import com.kitchensync360.app.model.StationType
import com.kitchensync360.app.ui.components.AllergyAlertBox
import com.kitchensync360.app.ui.components.EstimatedReadyText
import com.kitchensync360.app.ui.components.PlainCard
import com.kitchensync360.app.ui.components.StatusCountPill
import com.kitchensync360.app.ui.components.formatElapsedShort
import com.kitchensync360.app.ui.components.responsiveCardRows
import com.kitchensync360.app.ui.components.responsiveColumnCount
import com.kitchensync360.app.ui.theme.KsAmberSurface
import com.kitchensync360.app.ui.theme.KsAmberText
import com.kitchensync360.app.ui.theme.KsAmberWarning
import com.kitchensync360.app.ui.theme.KsBackground
import com.kitchensync360.app.ui.theme.KsBorder
import com.kitchensync360.app.ui.theme.KsBorderStrong
import com.kitchensync360.app.ui.theme.KsGreenPrimary
import com.kitchensync360.app.ui.theme.KsGreenSurface
import com.kitchensync360.app.ui.theme.KsGreenText
import com.kitchensync360.app.ui.theme.KsSurfaceElevated
import com.kitchensync360.app.ui.theme.KsSurfaceSubtle
import com.kitchensync360.app.ui.theme.KsTextMuted
import com.kitchensync360.app.ui.theme.KsTextPrimary
import com.kitchensync360.app.ui.theme.KsTextSecondary
import com.kitchensync360.app.ui.theme.StationBarAccent
import com.kitchensync360.app.ui.theme.StationFryerAccent
import com.kitchensync360.app.ui.theme.StationGrillAccent
import com.kitchensync360.app.ui.theme.StationPastryAccent
import kotlinx.coroutines.delay

@Composable
fun StationScreen(
    snapshot: RepositorySnapshot,
    onSelectStation: (StationType) -> Unit,
    onSetStationStatus: (orderId: String, station: StationType, status: KitchenStatus) -> Unit,
    modifier: Modifier = Modifier
) {
    val activeStation = snapshot.selectedStation
    var nowEpochMillis by remember { mutableLongStateOf(System.currentTimeMillis()) }

    LaunchedEffect(Unit) {
        while (true) {
            nowEpochMillis = System.currentTimeMillis()
            delay(1_000L)
        }
    }

    val stationOrders = remember(snapshot.orders, activeStation) {
        snapshot.orders.filter { orderWithItems ->
            val status = orderWithItems.order.orderStatus
            val isActiveOrder = status != OrderStatus.CANCELED && status != OrderStatus.PICKED_UP
            val hasStationItems = orderWithItems.itemsForStation(activeStation).isNotEmpty()
            isActiveOrder && hasStationItems
        }
    }

    val openStationOrders = remember(stationOrders, activeStation) {
        stationOrders
            .filter { it.stationSummary(activeStation) != StationSummaryState.READY }
            .sortedBy { it.order.orderNumber }
    }
    val completedStationOrders = remember(stationOrders, activeStation) {
        stationOrders
            .filter { it.stationSummary(activeStation) == StationSummaryState.READY }
            .sortedByDescending { it.order.orderNumber }
    }

    BoxWithConstraints(
        modifier = modifier
            .fillMaxSize()
            .padding(horizontal = 16.dp)
    ) {
        val columnCount = responsiveColumnCount(maxWidth)
        val wideStationBand = maxWidth >= 520.dp

        Column(modifier = Modifier.fillMaxSize()) {
            Spacer(modifier = Modifier.height(12.dp))

            val accent = stationAccent(activeStation)
            val pendingCount = openStationOrders.count { it.kitchenStatus(activeStation) == KitchenStatus.PENDING }
            val preparingCount = openStationOrders.size - pendingCount
            var showReady by remember(activeStation) { mutableStateOf(false) }

            // Station selector: one tile per station, coloured top edge, open-line count.
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                StationType.entries.forEach { station ->
                    val isSelected = station == activeStation
                    val stationColor = stationAccent(station)
                    val openLinesCount = snapshot.orders.sumOf { orderWithItems ->
                        if (orderWithItems.order.orderStatus in setOf(OrderStatus.CANCELED, OrderStatus.PICKED_UP)) {
                            0
                        } else {
                            orderWithItems.itemsForStation(station).count { it.itemStatus != ItemStatus.READY }
                        }
                    }
                    Column(
                        modifier = Modifier
                            .weight(1f)
                            .clip(RoundedCornerShape(8.dp))
                            .background(if (isSelected) stationColor.copy(alpha = 0.16f) else KsSurfaceSubtle)
                            .border(1.dp, if (isSelected) stationColor else KsBorder, RoundedCornerShape(8.dp))
                            .clickable { onSelectStation(station) }
                    ) {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(4.dp)
                                .background(stationColor)
                        )
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 8.dp, vertical = 9.dp),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(
                                text = station.displayName,
                                style = MaterialTheme.typography.titleSmall,
                                fontWeight = FontWeight.Bold,
                                color = if (isSelected) KsTextPrimary else KsTextSecondary,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.weight(1f, fill = false)
                            )
                            StatusCountPill(
                                count = openLinesCount,
                                textColor = if (openLinesCount > 0) KsAmberText else KsTextMuted,
                                backgroundColor = if (openLinesCount > 0) KsAmberSurface else KsBackground
                            )
                        }
                    }
                }
            }

            Spacer(modifier = Modifier.height(10.dp))

            // Station header band (single row: station title on left, status counts on right).
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(8.dp))
                    .background(accent.copy(alpha = 0.14f))
                    .padding(horizontal = 12.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(if (wideStationBand) 10.dp else 7.dp)
                ) {
                    Box(
                        modifier = Modifier
                            .size(if (wideStationBand) 12.dp else 10.dp)
                            .clip(RoundedCornerShape(3.dp))
                            .background(accent)
                    )
                    Text(
                        text = "${activeStation.displayName} Station",
                        style = if (wideStationBand) {
                            MaterialTheme.typography.titleLarge
                        } else {
                            MaterialTheme.typography.titleMedium.copy(fontSize = 14.5.sp)
                        },
                        fontWeight = FontWeight.ExtraBold,
                        color = accent,
                        maxLines = 1
                    )
                }
                Text(
                    text = "$pendingCount Pending · $preparingCount Preparing · ${completedStationOrders.size} Ready",
                    style = if (wideStationBand) {
                        MaterialTheme.typography.labelLarge
                    } else {
                        MaterialTheme.typography.labelMedium.copy(fontSize = 11.5.sp)
                    },
                    color = KsTextSecondary,
                    textAlign = TextAlign.End,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f)
                )
            }

            Spacer(modifier = Modifier.height(10.dp))

            // To Prepare / Ready to Serve tabs.
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(8.dp))
                    .background(KsBackground)
                    .border(1.dp, KsBorder, RoundedCornerShape(8.dp))
                    .padding(3.dp),
                horizontalArrangement = Arrangement.spacedBy(3.dp)
            ) {
                listOf(
                    Triple(false, "To Prepare", openStationOrders.size),
                    Triple(true, "Ready to Serve", completedStationOrders.size)
                ).forEach { (isReadyTab, label, count) ->
                    val isSelected = showReady == isReadyTab
                    Row(
                        modifier = Modifier
                            .weight(1f)
                            .height(36.dp)
                            .clip(RoundedCornerShape(6.dp))
                            .background(if (isSelected) KsSurfaceElevated else Color.Transparent)
                            .clickable { showReady = isReadyTab },
                        horizontalArrangement = Arrangement.Center,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(
                            text = label,
                            style = MaterialTheme.typography.labelLarge,
                            fontWeight = if (isSelected) FontWeight.SemiBold else FontWeight.Medium,
                            color = if (isSelected) KsTextPrimary else KsTextSecondary,
                            maxLines = 1
                        )
                        Spacer(modifier = Modifier.width(6.dp))
                        StatusCountPill(
                            count = count,
                            textColor = if (isReadyTab) KsGreenText else KsAmberText,
                            backgroundColor = if (isReadyTab) KsGreenSurface else KsAmberSurface
                        )
                    }
                }
            }

            Spacer(modifier = Modifier.height(12.dp))

            val shownOrders = if (showReady) completedStationOrders else openStationOrders
            if (shownOrders.isEmpty()) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(vertical = 40.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Text(
                        text = if (showReady) {
                            "No ${activeStation.displayName} Orders Ready Yet"
                        } else {
                            "Nothing to Prepare. New ${activeStation.displayName} Orders Appear Here."
                        },
                        style = MaterialTheme.typography.bodyLarge,
                        color = KsTextMuted
                    )
                }
            } else {
                LazyColumn(
                    modifier = Modifier.fillMaxSize(),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                    contentPadding = PaddingValues(bottom = 28.dp)
                ) {
                    responsiveCardRows(
                        itemsList = shownOrders,
                        columnCount = columnCount,
                        keyPrefix = "${if (showReady) "done" else "open"}_${activeStation.id}",
                        itemKey = { it.order.id }
                    ) { orderWithItems ->
                        StationOrderTicketCard(
                            orderWithItems = orderWithItems,
                            station = activeStation,
                            stationItems = orderWithItems.itemsForStation(activeStation),
                            nowEpochMillis = nowEpochMillis,
                            isOrderPending = snapshot.pendingOrderIds.contains(orderWithItems.order.id),
                            onSetStatus = { status ->
                                onSetStationStatus(orderWithItems.order.id, activeStation, status)
                            }
                        )
                    }
                }
            }
        }
    }
}

private fun stationAccent(station: StationType): Color = when (station) {
    StationType.GRILL -> StationGrillAccent
    StationType.FRYER -> StationFryerAccent
    StationType.PASTRY -> StationPastryAccent
    StationType.BAR -> StationBarAccent
}

@Composable
private fun StationOrderTicketCard(
    orderWithItems: OrderWithItems,
    station: StationType,
    stationItems: List<OrderItemDto>,
    nowEpochMillis: Long,
    isOrderPending: Boolean,
    onSetStatus: (KitchenStatus) -> Unit
) {
    val currentStatus = orderWithItems.kitchenStatus(station) ?: KitchenStatus.PENDING
    // Once every station is ready the waiter has been alerted and the ticket is locked.
    val orderLocked = orderWithItems.order.orderStatus != OrderStatus.PREPARING
    val ageSeconds = ((nowEpochMillis - orderWithItems.order.createdAtMillis) / 1000L).coerceAtLeast(0L)
    val isLate = (orderWithItems.secondsUntilEstimatedReady(nowEpochMillis) ?: 1L) < 0 &&
        currentStatus != KitchenStatus.READY
    val hasAllergy = orderWithItems.order.allergySummary != null
    val accent = stationAccent(station)

    val borderColor = when {
        hasAllergy -> KsRedDanger.copy(alpha = 0.6f)
        currentStatus == KitchenStatus.READY -> KsGreenPrimary.copy(alpha = 0.6f)
        currentStatus == KitchenStatus.PREPARING -> KsAmberWarning.copy(alpha = 0.6f)
        else -> KsBorder
    }

    PlainCard(
        modifier = Modifier.fillMaxHeight(),
        borderColor = borderColor,
        accentStripeColor = accent,
        contentPadding = PaddingValues(14.dp),
        footer = {
            KitchenStatusButtons(
                current = currentStatus,
                enabled = !isOrderPending && !orderLocked,
                busy = isOrderPending,
                onSelect = { if (it != currentStatus) onSetStatus(it) }
            )
        }
    ) {
        // Ticket header: table number and time since the order came in.
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                text = "Table ${orderWithItems.order.tableNumber}",
                style = MaterialTheme.typography.headlineMedium,
                fontWeight = FontWeight.ExtraBold,
                color = KsTextPrimary
            )
            Box(
                modifier = Modifier
                    .clip(RoundedCornerShape(5.dp))
                    .background(if (isLate) KsRedSurface else KsSurfaceElevated)
                    .padding(horizontal = 8.dp, vertical = 4.dp)
            ) {
                Text(
                    text = formatElapsedShort(ageSeconds),
                    style = MaterialTheme.typography.labelLarge,
                    fontWeight = FontWeight.Bold,
                    color = if (isLate) KsRedText else KsTextSecondary
                )
            }
        }

        orderWithItems.order.allergySummary?.let { allergies ->
            Spacer(modifier = Modifier.height(10.dp))
            AllergyAlertBox(summary = allergies)
        }

        Spacer(modifier = Modifier.height(10.dp))
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            stationItems.forEach { item ->
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        text = "${item.quantity}×",
                        style = MaterialTheme.typography.titleLarge,
                        fontWeight = FontWeight.ExtraBold,
                        color = accent,
                        modifier = Modifier.width(44.dp)
                    )
                    Text(
                        text = item.menuLabel,
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.SemiBold,
                        color = KsTextPrimary
                    )
                }
            }
        }

        if (currentStatus != KitchenStatus.READY) {
            Spacer(modifier = Modifier.height(8.dp))
            EstimatedReadyText(orderWithItems = orderWithItems, nowEpochMillis = nowEpochMillis)
        }
    }
}

/** Three kitchen status buttons for this station's part of the order; the current one is filled. */
@Composable
private fun RowScope.KitchenStatusButtons(
    current: KitchenStatus,
    enabled: Boolean,
    busy: Boolean,
    onSelect: (KitchenStatus) -> Unit
) {
    KitchenStatus.entries.forEachIndexed { index, status ->
        if (index > 0) Spacer(modifier = Modifier.width(6.dp))
        val selected = status == current
        val (fill, edge, text) = when (status) {
            KitchenStatus.PENDING -> Triple(KsSurfaceElevated, KsTextSecondary, KsTextPrimary)
            KitchenStatus.PREPARING -> Triple(KsAmberSurface, KsAmberWarning, KsAmberText)
            KitchenStatus.READY -> Triple(KsGreenPrimary, KsGreenPrimary, Color.White)
        }
        Surface(
            modifier = Modifier
                .weight(1f)
                .height(46.dp)
                .clip(RoundedCornerShape(7.dp))
                .clickable(enabled = enabled && !selected) { onSelect(status) },
            shape = RoundedCornerShape(7.dp),
            color = if (selected) fill else KsSurfaceSubtle,
            border = BorderStroke(1.dp, if (selected) edge else KsBorderStrong)
        ) {
            Box(contentAlignment = Alignment.Center, modifier = Modifier.padding(horizontal = 4.dp)) {
                Text(
                    text = if (busy && selected) "Saving…" else status.label,
                    style = MaterialTheme.typography.labelLarge,
                    fontWeight = FontWeight.Bold,
                    color = when {
                        selected -> text
                        enabled -> KsTextSecondary
                        else -> KsTextMuted
                    },
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
        }
    }
}
