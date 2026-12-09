package com.kitchensync360.app.ui.screens

import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.imePadding
import com.kitchensync360.app.ui.theme.KsSurface
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.Dialog
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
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
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.kitchensync360.app.data.RepositorySnapshot
import com.kitchensync360.app.model.Allergen
import com.kitchensync360.app.model.CreateOrderItemPayload
import com.kitchensync360.app.model.MenuItem
import com.kitchensync360.app.model.formatPeso
import com.kitchensync360.app.model.ItemStatus
import com.kitchensync360.app.model.OrderStatus
import com.kitchensync360.app.model.OrderWithItems
import com.kitchensync360.app.model.StationSummaryState
import com.kitchensync360.app.model.StationType
import com.kitchensync360.app.model.UNACKNOWLEDGED_TIMEOUT_SECONDS
import com.kitchensync360.app.ui.components.AllergyAlertBox
import com.kitchensync360.app.ui.components.ConfirmMetaCell
import com.kitchensync360.app.ui.components.EstimatedReadyText
import com.kitchensync360.app.ui.components.WaitTrackerRow
import com.kitchensync360.app.ui.components.ConfirmNoticeBlock
import com.kitchensync360.app.ui.components.ConfirmSummaryCard
import com.kitchensync360.app.ui.components.OverdueAlertBanner
import com.kitchensync360.app.ui.components.PlainCard
import com.kitchensync360.app.ui.components.PlainConfirmModal
import com.kitchensync360.app.ui.components.PlainModalDialog
import com.kitchensync360.app.ui.components.PlainOutlineButton
import com.kitchensync360.app.ui.components.PlainPrimaryButton
import com.kitchensync360.app.ui.components.StatusCountPill
import com.kitchensync360.app.ui.components.formatClockShort
import com.kitchensync360.app.ui.components.formatElapsedShort
import com.kitchensync360.app.ui.components.responsiveCardRows
import com.kitchensync360.app.ui.components.responsiveColumnCount
import com.kitchensync360.app.ui.theme.KsAmberSurface
import com.kitchensync360.app.ui.theme.KsAmberText
import com.kitchensync360.app.ui.theme.KsAmberWarning
import com.kitchensync360.app.ui.theme.KsBackground
import com.kitchensync360.app.ui.theme.KsBlueInfo
import com.kitchensync360.app.ui.theme.KsBlueSurface
import com.kitchensync360.app.ui.theme.KsBlueText
import com.kitchensync360.app.ui.theme.KsBorder
import com.kitchensync360.app.ui.theme.KsBorderStrong
import com.kitchensync360.app.ui.theme.KsGreenPrimary
import com.kitchensync360.app.ui.theme.KsGreenSurface
import com.kitchensync360.app.ui.theme.KsGreenText
import com.kitchensync360.app.ui.theme.KsRedDanger
import com.kitchensync360.app.ui.theme.KsRedSurface
import com.kitchensync360.app.ui.theme.KsRedText
import com.kitchensync360.app.ui.theme.KsSurfaceElevated
import com.kitchensync360.app.ui.theme.KsSurfaceSubtle
import com.kitchensync360.app.ui.theme.KsTextMuted
import com.kitchensync360.app.ui.theme.KsTextPrimary
import com.kitchensync360.app.ui.theme.KsTextSecondary
import kotlinx.coroutines.delay

private enum class DashboardFilter(val label: String, val matchingStatus: OrderStatus?) {
    ALL("All Orders", null),
    PREPARING("Preparing", OrderStatus.PREPARING),
    READY("Ready", OrderStatus.READY),
    ACKNOWLEDGED("Acknowledged", OrderStatus.ACKNOWLEDGED),
    PICKED_UP("Picked Up", OrderStatus.PICKED_UP)
}

private data class DashboardSection(
    val status: OrderStatus,
    val title: String,
    val subtitle: String,
    val orders: List<OrderWithItems>
)

@Composable
fun DashboardScreen(
    snapshot: RepositorySnapshot,
    onCreateOrder: (tableNumber: Int, items: List<CreateOrderItemPayload>, allergens: List<String>, allergyNotes: String?) -> Unit,
    onCancelOrder: (orderId: String) -> Unit,
    modifier: Modifier = Modifier
) {
    var selectedFilter by remember { mutableStateOf(DashboardFilter.ALL) }
    var showCreateOrderModal by remember { mutableStateOf(false) }
    var cancelTargetOrderId by remember { mutableStateOf<String?>(null) }
    var nowEpochMillis by remember { mutableLongStateOf(System.currentTimeMillis()) }

    // 1-second ticker to evaluate the 30-second unacknowledged warning from backend ready_at
    LaunchedEffect(Unit) {
        while (true) {
            nowEpochMillis = System.currentTimeMillis()
            delay(1_000L)
        }
    }

    val nonCanceledOrders = remember(snapshot.orders) {
        snapshot.orders.filter { it.order.orderStatus != OrderStatus.CANCELED }
    }

    val preparingOrders = nonCanceledOrders.filter { it.order.orderStatus == OrderStatus.PREPARING }
    val readyOrders = nonCanceledOrders.filter { it.order.orderStatus == OrderStatus.READY }
    val acknowledgedOrders = nonCanceledOrders.filter { it.order.orderStatus == OrderStatus.ACKNOWLEDGED }
    val pickedUpOrders = nonCanceledOrders.filter { it.order.orderStatus == OrderStatus.PICKED_UP }

    val overdueOrders = readyOrders.filter {
        it.isUnacknowledgedOverdue(nowEpochMillis, UNACKNOWLEDGED_TIMEOUT_SECONDS)
    }

    val cancelTarget = remember(cancelTargetOrderId, snapshot.orders) {
        cancelTargetOrderId?.let { id ->
            snapshot.orders.firstOrNull { it.order.id == id && it.canCancel }
        }
    }

    BoxWithConstraints(
        modifier = modifier
            .fillMaxSize()
            .padding(horizontal = 16.dp)
    ) {
        val columnCount = responsiveColumnCount(maxWidth)
        val wideFilterTabs = maxWidth >= 600.dp

        Column(modifier = Modifier.fillMaxSize()) {
            Spacer(modifier = Modifier.height(12.dp))

            // Top Bar: Expeditor Overview & Primary "+ New Order" CTA
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = "Expeditor Pass",
                        style = MaterialTheme.typography.headlineMedium,
                        color = KsTextPrimary
                    )
                    val activeCount = preparingOrders.size + readyOrders.size + acknowledgedOrders.size
                    Text(
                        text = if (activeCount == 0) {
                            "No Active Orders on the Pass"
                        } else {
                            "${preparingOrders.size} Preparing · ${readyOrders.size} Ready · ${acknowledgedOrders.size} Acknowledged"
                        },
                        style = MaterialTheme.typography.bodyMedium,
                        color = KsTextSecondary
                    )
                }
                Spacer(modifier = Modifier.width(12.dp))
                PlainPrimaryButton(
                    text = "+ New Order",
                    onClick = { showCreateOrderModal = true },
                    enabled = !snapshot.isCreatingOrder,
                    minHeight = 40.dp
                )
            }

            // Single-row overdue alert strip matching web-dashboard
            if (overdueOrders.isNotEmpty()) {
                Spacer(modifier = Modifier.height(8.dp))
                OverdueAlertBanner(
                    overdueOrders = overdueOrders,
                    nowEpochMillis = nowEpochMillis,
                    title = if (overdueOrders.size == 1) {
                        "1 Order Ready, No Waiter Yet"
                    } else {
                        "${overdueOrders.size} Orders Ready, No Waiter Yet"
                    },
                    actionLabel = if (selectedFilter != DashboardFilter.READY) {
                        "Show Ready (${readyOrders.size})"
                    } else {
                        null
                    },
                    onActionClick = if (selectedFilter != DashboardFilter.READY) {
                        { selectedFilter = DashboardFilter.READY }
                    } else {
                        null
                    },
                    onTableClick = { selectedFilter = DashboardFilter.READY }
                )
            }

            Spacer(modifier = Modifier.height(12.dp))

            // Filter tabs in a grid (3 per row) so every tab is visible without sideways scrolling.
            val filterCount: (DashboardFilter) -> Int = { filter ->
                when (filter) {
                    DashboardFilter.ALL -> nonCanceledOrders.size
                    DashboardFilter.PREPARING -> preparingOrders.size
                    DashboardFilter.READY -> readyOrders.size
                    DashboardFilter.ACKNOWLEDGED -> acknowledgedOrders.size
                    DashboardFilter.PICKED_UP -> pickedUpOrders.size
                }
            }
            val tabsPerRow = if (wideFilterTabs) DashboardFilter.entries.size else 3
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(8.dp))
                    .background(KsBackground)
                    .border(1.dp, KsBorder, RoundedCornerShape(8.dp))
                    .padding(3.dp),
                verticalArrangement = Arrangement.spacedBy(3.dp)
            ) {
                DashboardFilter.entries.chunked(tabsPerRow).forEach { rowFilters ->
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(3.dp)
                    ) {
                        rowFilters.forEach { filter ->
                            val isSelected = selectedFilter == filter
                            val (pillTextColor, pillBgColor) = statusHighlightColors(status = filter.matchingStatus)
                            Row(
                                modifier = Modifier
                                    .weight(1f)
                                    .height(36.dp)
                                    .clip(RoundedCornerShape(6.dp))
                                    .background(if (isSelected) KsSurfaceElevated else Color.Transparent)
                                    .clickable { selectedFilter = filter }
                                    .padding(horizontal = 4.dp),
                                horizontalArrangement = Arrangement.Center,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Text(
                                    text = filter.label,
                                    style = MaterialTheme.typography.labelLarge,
                                    fontWeight = if (isSelected) FontWeight.SemiBold else FontWeight.Medium,
                                    color = if (isSelected) KsTextPrimary else KsTextSecondary,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                                Spacer(modifier = Modifier.width(5.dp))
                                StatusCountPill(
                                    count = filterCount(filter),
                                    textColor = pillTextColor,
                                    backgroundColor = pillBgColor
                                )
                            }
                        }
                    }
                }
            }

            Spacer(modifier = Modifier.height(12.dp))

            val sections = remember(
                selectedFilter,
                preparingOrders,
                readyOrders,
                acknowledgedOrders,
                pickedUpOrders
            ) {
                when (selectedFilter) {
                    DashboardFilter.ALL -> listOf(
                        DashboardSection(OrderStatus.READY, "Ready", "Waiting for Waiter", readyOrders),
                        DashboardSection(OrderStatus.PREPARING, "Preparing", "In Kitchen", preparingOrders),
                        DashboardSection(OrderStatus.ACKNOWLEDGED, "Acknowledged", "Heading to Pass", acknowledgedOrders),
                        DashboardSection(OrderStatus.PICKED_UP, "Picked Up", "Completed", pickedUpOrders)
                    )
                    DashboardFilter.PREPARING -> listOf(
                        DashboardSection(OrderStatus.PREPARING, "Preparing", "In Kitchen", preparingOrders)
                    )
                    DashboardFilter.READY -> listOf(
                        DashboardSection(OrderStatus.READY, "Ready", "Waiting for Waiter", readyOrders)
                    )
                    DashboardFilter.ACKNOWLEDGED -> listOf(
                        DashboardSection(OrderStatus.ACKNOWLEDGED, "Acknowledged", "Heading to Pass", acknowledgedOrders)
                    )
                    DashboardFilter.PICKED_UP -> listOf(
                        DashboardSection(OrderStatus.PICKED_UP, "Picked Up", "Completed", pickedUpOrders)
                    )
                }
            }

            LazyColumn(
                modifier = Modifier.fillMaxSize(),
                verticalArrangement = Arrangement.spacedBy(10.dp),
                contentPadding = PaddingValues(bottom = 28.dp)
            ) {
                sections.forEach { section ->
                    val (titleColor, countBg) = statusHighlightColors(
                        status = section.status,
                        isOverdue = section.status == OrderStatus.READY && overdueOrders.isNotEmpty()
                    )

                    item(key = "section_header_${section.status.id}") {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(top = 6.dp, bottom = 2.dp),
                            contentAlignment = Alignment.Center
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(8.dp)
                            ) {
                                Text(
                                    text = section.title,
                                    style = MaterialTheme.typography.titleMedium,
                                    fontWeight = FontWeight.Bold,
                                    color = titleColor
                                )
                                StatusCountPill(
                                    count = section.orders.size,
                                    textColor = titleColor,
                                    backgroundColor = countBg,
                                    borderColor = titleColor.copy(alpha = 0.35f)
                                )
                            }
                        }
                    }

                    if (section.orders.isEmpty()) {
                        item(key = "empty_${section.status.id}") {
                            Box(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(6.dp))
                                    .background(KsSurfaceSubtle)
                                    .padding(horizontal = 14.dp, vertical = 14.dp),
                                contentAlignment = Alignment.Center
                            ) {
                                Text(
                                    text = "No Orders in ${section.title}",
                                    style = MaterialTheme.typography.bodyMedium,
                                    color = KsTextMuted
                                )
                            }
                        }
                    } else {
                        responsiveCardRows(
                            itemsList = section.orders,
                            columnCount = columnCount,
                            keyPrefix = "dash_${section.status.id}",
                            itemKey = { it.order.id }
                        ) { orderWithItems ->
                            DashboardOrderCard(
                                orderWithItems = orderWithItems,
                                nowEpochMillis = nowEpochMillis,
                                isPending = snapshot.pendingOrderIds.contains(orderWithItems.order.id),
                                onRequestCancel = { cancelTargetOrderId = orderWithItems.order.id }
                            )
                        }
                    }
                }
            }
        }
    }

    if (showCreateOrderModal) {
        CreateOrderModal(
            menu = snapshot.menu,
            onDismiss = { showCreateOrderModal = false },
            onSubmit = { tableNumber, items, allergens, allergyNotes ->
                onCreateOrder(tableNumber, items, allergens, allergyNotes)
                showCreateOrderModal = false
            }
        )
    }

    if (cancelTarget != null) {
        CancelOrderConfirmModal(
            orderWithItems = cancelTarget,
            nowEpochMillis = nowEpochMillis,
            isPending = snapshot.pendingOrderIds.contains(cancelTarget.order.id),
            onDismiss = { cancelTargetOrderId = null },
            onConfirmCancel = {
                val id = cancelTarget.order.id
                cancelTargetOrderId = null
                onCancelOrder(id)
            }
        )
    }
}

private fun statusHighlightColors(
    status: OrderStatus?,
    isOverdue: Boolean = false
): Pair<Color, Color> = when {
    isOverdue -> KsRedText to KsRedSurface
    status == OrderStatus.PREPARING -> KsAmberText to KsAmberSurface
    status == OrderStatus.READY -> KsGreenText to KsGreenSurface
    status == OrderStatus.ACKNOWLEDGED -> KsBlueText to KsBlueSurface
    status == OrderStatus.PICKED_UP -> KsTextSecondary to KsSurfaceElevated
    else -> KsGreenText to KsGreenSurface
}

@Composable
private fun DashboardOrderCard(
    orderWithItems: OrderWithItems,
    nowEpochMillis: Long,
    isPending: Boolean,
    onRequestCancel: () -> Unit
) {
    val order = orderWithItems.order
    val isOverdue = orderWithItems.isUnacknowledgedOverdue(
        nowEpochMillis = nowEpochMillis,
        timeoutSeconds = UNACKNOWLEDGED_TIMEOUT_SECONDS
    )
    val readyElapsedSec = orderWithItems.readyElapsedSeconds(nowEpochMillis)
    val orderAgeSec = ((nowEpochMillis - order.createdAtMillis) / 1000L).coerceAtLeast(0L)

    val stripeColor = when {
        isOverdue -> KsRedDanger
        order.orderStatus == OrderStatus.READY -> KsGreenPrimary
        order.orderStatus == OrderStatus.ACKNOWLEDGED -> KsBlueInfo
        order.orderStatus == OrderStatus.PREPARING -> KsAmberWarning
        else -> KsBorderStrong
    }

    val borderColor = when {
        isOverdue -> KsRedDanger
        order.orderStatus == OrderStatus.READY -> KsGreenPrimary
        else -> KsBorder
    }

    // Footer band takes the colour of the order's column (like the web board).
    val footerColor = when {
        isOverdue -> KsRedSurface
        order.orderStatus == OrderStatus.READY -> KsGreenSurface
        order.orderStatus == OrderStatus.ACKNOWLEDGED -> KsBlueSurface
        order.orderStatus == OrderStatus.PREPARING -> KsAmberSurface
        else -> Color.Black.copy(alpha = 0.24f)
    }

    PlainCard(
        modifier = Modifier.fillMaxHeight(),
        borderColor = borderColor,
        accentStripeColor = stripeColor,
        contentPadding = PaddingValues(14.dp),
        footerColor = footerColor,
        footer = {
            if (orderWithItems.canCancel) {
                PlainOutlineButton(
                    text = if (isPending) "Canceling…" else "Cancel Order",
                    onClick = onRequestCancel,
                    enabled = !isPending,
                    borderColor = KsRedDanger.copy(alpha = 0.55f),
                    textColor = KsRedText,
                    minHeight = 34.dp
                )
            } else {
                Spacer(modifier = Modifier.width(1.dp))
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(text = "Total", style = MaterialTheme.typography.labelLarge, color = KsTextMuted)
                Spacer(modifier = Modifier.width(8.dp))
                Text(
                    text = formatPeso(order.totalAmount),
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.Bold,
                    color = KsTextPrimary
                )
            }
        }
    ) {
        // Row 1: Table Number, Order #, Elapsed / Timing Badge
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.weight(1f)
            ) {
                Text(
                    text = "Table ${order.tableNumber}",
                    style = MaterialTheme.typography.headlineMedium,
                    fontWeight = FontWeight.Bold,
                    color = KsTextPrimary
                )
                Spacer(modifier = Modifier.width(8.dp))
                Text(
                    text = orderWithItems.displayOrderNumber,
                    style = MaterialTheme.typography.titleMedium,
                    color = KsTextSecondary
                )
            }

            val timingLabel = when (order.orderStatus) {
                OrderStatus.PREPARING -> formatElapsedShort(orderAgeSec)
                OrderStatus.READY -> if (isOverdue) {
                    "Overdue · ${formatElapsedShort(readyElapsedSec)}"
                } else {
                    "Ready ${readyElapsedSec}s"
                }
                OrderStatus.ACKNOWLEDGED -> {
                    val readyMs = order.readyAtMillis
                    val ackMs = order.acknowledgedAtMillis
                    if (readyMs != null && ackMs != null) {
                        "Ack in ${formatElapsedShort(((ackMs - readyMs) / 1000L).coerceAtLeast(0L))}"
                    } else {
                        "Acknowledged"
                    }
                }
                OrderStatus.PICKED_UP -> formatClockShort(order.pickedUpAt)
                OrderStatus.CANCELED -> "Canceled"
            }

            OrderTimingPill(
                text = timingLabel,
                status = order.orderStatus,
                isOverdue = isOverdue
            )
        }

        order.allergySummary?.let { allergies ->
            Spacer(modifier = Modifier.height(8.dp))
            AllergyAlertBox(summary = allergies)
        }

        // Row 2: Station Readiness Strip for the stations this order needs (hidden once Picked Up)
        val requiredStations = StationType.entries.filter {
            orderWithItems.stationSummary(it) != StationSummaryState.NOT_REQUIRED
        }
        if (order.orderStatus != OrderStatus.PICKED_UP && requiredStations.isNotEmpty()) {
            Spacer(modifier = Modifier.height(10.dp))
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                requiredStations.forEach { station ->
                    val summary = orderWithItems.stationSummary(station)
                    val labelColor = when (summary) {
                        StationSummaryState.READY -> KsGreenText
                        StationSummaryState.PREPARING -> KsAmberText
                        StationSummaryState.PENDING -> KsTextPrimary
                        StationSummaryState.NOT_REQUIRED -> KsTextMuted
                    }
                    Column(
                        modifier = Modifier
                            .weight(1f)
                            .clip(RoundedCornerShape(5.dp))
                            .background(KsBackground)
                            .padding(horizontal = 6.dp, vertical = 6.dp),
                        horizontalAlignment = Alignment.CenterHorizontally
                    ) {
                        Text(
                            text = station.displayName.uppercase(),
                            style = MaterialTheme.typography.labelMedium,
                            color = KsTextMuted,
                            maxLines = 1
                        )
                        Spacer(modifier = Modifier.height(2.dp))
                        Text(
                            text = summary.label,
                            style = MaterialTheme.typography.labelLarge,
                            fontWeight = FontWeight.SemiBold,
                            color = labelColor,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                }
            }
        }

        Spacer(modifier = Modifier.height(10.dp))

        // Row 3: Line Items (show live status while Preparing; station name once Ready/Picked Up)
        Column(verticalArrangement = Arrangement.spacedBy(5.dp)) {
            orderWithItems.items.forEach { item ->
                val showLiveItemStatus = order.orderStatus == OrderStatus.PREPARING
                val metaColor = if (showLiveItemStatus) {
                    when (item.itemStatus) {
                        ItemStatus.READY -> KsGreenText
                        ItemStatus.PREPARING -> KsAmberText
                        ItemStatus.PENDING -> KsTextSecondary
                    }
                } else {
                    KsTextMuted
                }
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier.weight(1f)
                    ) {
                        Text(
                            text = "${item.quantity}×",
                            style = MaterialTheme.typography.bodyLarge,
                            fontWeight = FontWeight.Bold,
                            color = KsTextPrimary
                        )
                        Spacer(modifier = Modifier.width(8.dp))
                        Text(
                            text = item.menuLabel,
                            style = MaterialTheme.typography.bodyLarge,
                            color = KsTextPrimary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                    Spacer(modifier = Modifier.width(8.dp))
                    Text(
                        text = if (showLiveItemStatus) {
                            item.itemStatus.displayName
                        } else {
                            item.stationType.displayName
                        },
                        style = MaterialTheme.typography.labelMedium,
                        fontWeight = FontWeight.Medium,
                        color = metaColor
                    )
                    Spacer(modifier = Modifier.width(8.dp))
                    Text(
                        text = formatPeso(item.lineTotal),
                        style = MaterialTheme.typography.labelMedium,
                        color = KsTextSecondary
                    )
                }
            }
        }

        // Row 4: Waiting-time tracker + estimate + order total
        Spacer(modifier = Modifier.height(10.dp))
        WaitTrackerRow(orderWithItems = orderWithItems, nowEpochMillis = nowEpochMillis)
        EstimatedReadyText(
            orderWithItems = orderWithItems,
            nowEpochMillis = nowEpochMillis,
            modifier = Modifier.padding(top = 4.dp)
        )
    }
}

@Composable
private fun OrderTimingPill(
    text: String,
    status: OrderStatus,
    isOverdue: Boolean
) {
    val (bg, border, textColor) = when {
        isOverdue -> Triple(KsRedDanger, KsRedDanger, Color.White)
        status == OrderStatus.PREPARING -> Triple(KsAmberSurface, KsAmberWarning.copy(alpha = 0.4f), KsAmberText)
        status == OrderStatus.READY -> Triple(KsGreenSurface, KsGreenPrimary.copy(alpha = 0.45f), KsGreenText)
        status == OrderStatus.ACKNOWLEDGED -> Triple(KsBlueSurface, KsBlueInfo.copy(alpha = 0.45f), KsBlueText)
        else -> Triple(KsSurfaceElevated, KsBorder, KsTextSecondary)
    }

    Box(
        modifier = Modifier
            .clip(RoundedCornerShape(4.dp))
            .background(bg)
            .border(1.dp, border, RoundedCornerShape(4.dp))
            .padding(horizontal = 8.dp, vertical = 4.dp)
    ) {
        Text(
            text = text,
            style = MaterialTheme.typography.labelMedium,
            fontWeight = FontWeight.Bold,
            color = textColor,
            maxLines = 1
        )
    }
}

@Composable
private fun CancelOrderConfirmModal(
    orderWithItems: OrderWithItems,
    nowEpochMillis: Long,
    isPending: Boolean,
    onDismiss: () -> Unit,
    onConfirmCancel: () -> Unit
) {
    val order = orderWithItems.order
    val totalQty = orderWithItems.items.sumOf { it.quantity }
    val statusColor = when (order.orderStatus) {
        OrderStatus.PREPARING -> KsAmberText
        OrderStatus.READY -> KsGreenText
        OrderStatus.ACKNOWLEDGED -> KsBlueText
        else -> KsTextPrimary
    }

    val (timingLabel, timingValue) = when (order.orderStatus) {
        OrderStatus.READY -> "Waiting" to formatElapsedShort(orderWithItems.readyElapsedSeconds(nowEpochMillis))
        OrderStatus.ACKNOWLEDGED -> {
            val readyMs = order.readyAtMillis
            val ackMs = order.acknowledgedAtMillis
            val ackText = if (readyMs != null && ackMs != null) {
                formatElapsedShort(((ackMs - readyMs) / 1000L).coerceAtLeast(0L))
            } else {
                "Confirmed"
            }
            "Waiter Ack" to ackText
        }
        else -> {
            val ageSec = ((nowEpochMillis - order.createdAtMillis) / 1000L).coerceAtLeast(0L)
            "Elapsed" to formatElapsedShort(ageSec)
        }
    }

    val statusImpact = when (order.orderStatus) {
        OrderStatus.PREPARING -> "Removes this ticket from every active station display immediately."
        OrderStatus.READY -> "Clears the active ready alert from the waiter phone and paired Wear OS watch."
        OrderStatus.ACKNOWLEDGED -> "The waiter already acknowledged this alert. Notify them directly if items were already plated."
        else -> "This ticket will be closed and removed from active displays."
    }

    PlainConfirmModal(
        title = "Cancel Table ${order.tableNumber}",
        subtitle = "Order ${orderWithItems.displayOrderNumber} · Placed ${formatClockShort(order.createdAt)}",
        confirmLabel = if (isPending) "Canceling…" else "Yes, Cancel Order",
        cancelLabel = "Keep Order",
        destructive = true,
        busy = isPending,
        onDismiss = onDismiss,
        onConfirm = onConfirmCancel
    ) {
        ConfirmSummaryCard {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(5.dp))
                    .background(KsSurfaceElevated)
                    .padding(horizontal = 12.dp, vertical = 10.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                ConfirmMetaCell(
                    label = "Status",
                    value = order.orderStatus.displayName,
                    valueColor = statusColor,
                    modifier = Modifier.weight(1f)
                )
                ConfirmMetaCell(
                    label = "Items",
                    value = "$totalQty (${orderWithItems.items.size} ${if (orderWithItems.items.size == 1) "line" else "lines"})",
                    modifier = Modifier.weight(1f)
                )
                ConfirmMetaCell(
                    label = timingLabel,
                    value = timingValue,
                    modifier = Modifier.weight(1f)
                )
            }

            Column(
                modifier = Modifier.fillMaxWidth(),
                verticalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                orderWithItems.items.forEach { item ->
                    val itemColor = when (item.itemStatus) {
                        ItemStatus.READY -> KsGreenText
                        ItemStatus.PREPARING -> KsAmberText
                        ItemStatus.PENDING -> KsTextSecondary
                    }
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Row(
                            modifier = Modifier.weight(1f),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(
                                text = "${item.quantity}×",
                                style = MaterialTheme.typography.bodyLarge,
                                fontWeight = FontWeight.Bold,
                                color = KsGreenText
                            )
                            Spacer(modifier = Modifier.width(8.dp))
                            Text(
                                text = item.menuLabel,
                                style = MaterialTheme.typography.bodyLarge,
                                color = KsTextPrimary,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                        Spacer(modifier = Modifier.width(8.dp))
                        Text(
                            text = "${item.stationType.displayName} · ${item.itemStatus.displayName}",
                            style = MaterialTheme.typography.labelMedium,
                            fontWeight = FontWeight.Medium,
                            color = itemColor
                        )
                    }
                }
            }
        }

        ConfirmNoticeBlock(
            title = "Action Cannot Be Undone",
            body = statusImpact,
            isDanger = true
        )
    }
}

private enum class OrderPane(val label: String) { TABLE("Table"), MENU("Menu"), ALLERGIES("Allergies"), TICKET("Ticket") }

/**
 * Full-screen New Order (same layout as the web dashboard): Table, Menu, Allergies and Ticket
 * panes. On phones they are steps; on wide screens the ticket stays beside the other panes.
 */
@Composable
private fun CreateOrderModal(
    menu: List<MenuItem>,
    onDismiss: () -> Unit,
    onSubmit: (tableNumber: Int, items: List<CreateOrderItemPayload>, allergens: List<String>, allergyNotes: String?) -> Unit
) {
    var tableNumber by remember { mutableStateOf<Int?>(null) }
    var customTableText by remember { mutableStateOf("") }
    var activeStation by remember { mutableStateOf(StationType.GRILL) }
    var pane by remember { mutableStateOf(OrderPane.TABLE) }
    val quantities = remember { mutableStateMapOf<String, Int>() }
    var validationError by remember { mutableStateOf<String?>(null) }
    val selectedAllergens = remember { mutableStateListOf<String>() }
    var allergyNotes by remember { mutableStateOf("") }

    val selectedMenuEntries = menu.filter { (quantities[it.id] ?: 0) > 0 }
    val orderTotal = selectedMenuEntries.sumOf { it.price * (quantities[it.id] ?: 0) }
    val totalSelectedItems = selectedMenuEntries.sumOf { quantities[it.id] ?: 0 }
    val allergyCount = selectedAllergens.size + if (allergyNotes.isNotBlank()) 1 else 0

    fun addOne(item: MenuItem) {
        val qty = quantities[item.id] ?: 0
        if (qty < item.maxOrderQuantity) {
            quantities[item.id] = qty + 1
            validationError = null
        } else {
            validationError = if (item.maxOrderQuantity == 0) "${item.label} Is Not Available Right Now."
            else "Only ${item.maxOrderQuantity} ${item.label} Left in Stock."
        }
    }
    fun removeOne(item: MenuItem) {
        val next = (quantities[item.id] ?: 0) - 1
        if (next <= 0) quantities.remove(item.id) else quantities[item.id] = next
        validationError = null
    }
    fun clearTicket() {
        quantities.clear()
        validationError = null
    }
    fun submit() {
        val tableNum = tableNumber
        val payloads = selectedMenuEntries.map { item ->
            CreateOrderItemPayload(
                menuItemId = item.id,
                menuLabel = item.label,
                quantity = quantities[item.id] ?: 1,
                station = item.station.id
            )
        }
        when {
            tableNum == null || tableNum !in 1..999 -> {
                validationError = "Select a Table First."
                pane = OrderPane.TABLE
            }
            payloads.isEmpty() -> {
                validationError = "Add at Least One Dish or Drink."
                pane = OrderPane.MENU
            }
            else -> onSubmit(tableNum, payloads, selectedAllergens.toList(), allergyNotes.trim().ifEmpty { null })
        }
    }

    // Dialog windows don't receive the navigation-bar inset here, so read it from the activity window.
    val navBarBottom = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false)
    ) {
        Surface(modifier = Modifier.fillMaxSize(), color = KsBackground) {
            BoxWithConstraints(
                modifier = Modifier.fillMaxSize()
            ) {
                val wide = maxWidth >= 840.dp
                val tileColumns = when {
                    maxWidth >= 1100.dp -> 4
                    maxWidth >= 600.dp -> 3
                    else -> 2
                }
                // On wide screens the ticket is always visible, so it is not a step.
                val panes = if (wide) OrderPane.entries.filter { it != OrderPane.TICKET } else OrderPane.entries
                val shownPane = if (wide && pane == OrderPane.TICKET) OrderPane.MENU else pane

                Column(modifier = Modifier.fillMaxSize().imePadding()) {
                    // Header
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .background(KsSurfaceSubtle)
                            .padding(start = 16.dp, end = 8.dp, top = 8.dp, bottom = 8.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(
                            text = "New Order",
                            style = MaterialTheme.typography.titleLarge,
                            fontWeight = FontWeight.Bold,
                            color = KsTextPrimary,
                            modifier = Modifier.weight(1f)
                        )
                        Box(
                            modifier = Modifier
                                .size(40.dp)
                                .clip(RoundedCornerShape(8.dp))
                                .clickable(onClick = onDismiss),
                            contentAlignment = Alignment.Center
                        ) {
                            Text(text = "✕", style = MaterialTheme.typography.titleMedium, color = KsTextSecondary)
                        }
                    }

                    // Step tabs
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 12.dp, vertical = 8.dp)
                            .clip(RoundedCornerShape(8.dp))
                            .background(KsSurfaceSubtle)
                            .padding(3.dp),
                        horizontalArrangement = Arrangement.spacedBy(3.dp)
                    ) {
                        panes.forEach { step ->
                            val selected = shownPane == step
                            val label = when (step) {
                                OrderPane.TABLE -> tableNumber?.let { "Table $it" } ?: "Table"
                                else -> step.label
                            }
                            val count = when (step) {
                                OrderPane.MENU, OrderPane.TICKET -> totalSelectedItems
                                OrderPane.ALLERGIES -> allergyCount
                                OrderPane.TABLE -> 0
                            }
                            Row(
                                modifier = Modifier
                                    .weight(1f)
                                    .height(38.dp)
                                    .clip(RoundedCornerShape(6.dp))
                                    .background(if (selected) KsSurfaceElevated else Color.Transparent)
                                    .clickable { pane = step },
                                horizontalArrangement = Arrangement.Center,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Text(
                                    text = label,
                                    style = MaterialTheme.typography.labelLarge,
                                    fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium,
                                    color = if (selected) KsTextPrimary else KsTextSecondary,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                                if (count > 0) {
                                    Spacer(modifier = Modifier.width(5.dp))
                                    StatusCountPill(
                                        count = count,
                                        textColor = if (step == OrderPane.ALLERGIES) KsRedText else KsGreenText,
                                        backgroundColor = if (step == OrderPane.ALLERGIES) KsRedSurface else KsGreenSurface
                                    )
                                }
                            }
                        }
                    }

                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .weight(1f)
                            .padding(horizontal = 12.dp),
                        horizontalArrangement = Arrangement.spacedBy(12.dp)
                    ) {
                        Box(modifier = Modifier.weight(1f).fillMaxHeight()) {
                            when (shownPane) {
                                OrderPane.TABLE -> OrderTablePane(
                                    selected = tableNumber,
                                    customText = customTableText,
                                    columns = if (wide) 8 else 5,
                                    onCustomTextChange = { input ->
                                        customTableText = input.filter { it.isDigit() }.take(3)
                                        customTableText.toIntOrNull()?.takeIf { it in 1..999 }?.let { tableNumber = it }
                                        validationError = null
                                    },
                                    onSelect = { num ->
                                        tableNumber = num
                                        customTableText = ""
                                        validationError = null
                                        pane = OrderPane.MENU
                                    }
                                )
                                OrderPane.MENU -> OrderMenuPane(
                                    menu = menu,
                                    activeStation = activeStation,
                                    quantities = quantities,
                                    columns = if (wide) (tileColumns - 1).coerceAtLeast(2) else tileColumns,
                                    onStationChange = { activeStation = it },
                                    onAdd = { addOne(it) },
                                    onRemove = { removeOne(it) }
                                )
                                OrderPane.ALLERGIES -> OrderAllergiesPane(
                                    selectedAllergens = selectedAllergens,
                                    notes = allergyNotes,
                                    onNotesChange = { allergyNotes = it.take(300) }
                                )
                                OrderPane.TICKET -> OrderTicketPane(
                                    tableNumber = tableNumber,
                                    entries = selectedMenuEntries,
                                    quantities = quantities,
                                    onAdd = { addOne(it) },
                                    onRemove = { removeOne(it) },
                                    onClear = { clearTicket() }
                                )
                            }
                        }
                        if (wide) {
                            Box(modifier = Modifier.width(340.dp).fillMaxHeight()) {
                                OrderTicketPane(
                                    tableNumber = tableNumber,
                                    entries = selectedMenuEntries,
                                    quantities = quantities,
                                    onAdd = { addOne(it) },
                                    onRemove = { removeOne(it) },
                                    onClear = { clearTicket() }
                                )
                            }
                        }
                    }

                    // Error, Total band and actions (always visible)
                    validationError?.let { error ->
                        Text(
                            text = error,
                            style = MaterialTheme.typography.bodyMedium,
                            fontWeight = FontWeight.SemiBold,
                            color = KsRedText,
                            modifier = Modifier.padding(horizontal = 16.dp, vertical = 6.dp)
                        )
                    }
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .background(KsGreenSurface)
                            .padding(horizontal = 16.dp, vertical = 10.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(
                            text = "Total",
                            style = MaterialTheme.typography.titleMedium,
                            fontWeight = FontWeight.SemiBold,
                            color = KsTextSecondary
                        )
                        Text(
                            text = formatPeso(orderTotal),
                            style = MaterialTheme.typography.titleLarge,
                            fontWeight = FontWeight.ExtraBold,
                            color = KsTextPrimary
                        )
                    }
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .background(KsSurfaceSubtle)
                            .padding(bottom = navBarBottom)
                            .padding(horizontal = 12.dp, vertical = 10.dp),
                        horizontalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        PlainOutlineButton(
                            text = "Cancel",
                            onClick = onDismiss,
                            minHeight = 46.dp,
                            modifier = Modifier.weight(0.4f)
                        )
                        PlainPrimaryButton(
                            text = if (totalSelectedItems > 0) "Send to Kitchen ($totalSelectedItems)" else "Send to Kitchen",
                            enabled = totalSelectedItems > 0 && tableNumber != null,
                            onClick = { submit() },
                            minHeight = 46.dp,
                            modifier = Modifier.weight(0.6f)
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun OrderTablePane(
    selected: Int?,
    customText: String,
    columns: Int,
    onCustomTextChange: (String) -> Unit,
    onSelect: (Int) -> Unit
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(vertical = 4.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        (1..20).chunked(columns).forEach { rowTables ->
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                rowTables.forEach { num ->
                    val isSelected = selected == num
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .height(56.dp)
                            .clip(RoundedCornerShape(8.dp))
                            .background(if (isSelected) KsGreenPrimary else KsSurfaceElevated)
                            .border(1.dp, if (isSelected) KsGreenPrimary else KsBorder, RoundedCornerShape(8.dp))
                            .clickable { onSelect(num) },
                        contentAlignment = Alignment.Center
                    ) {
                        Text(
                            text = num.toString(),
                            style = MaterialTheme.typography.titleLarge,
                            fontWeight = FontWeight.Bold,
                            color = if (isSelected) Color.White else KsTextPrimary
                        )
                    }
                }
                repeat(columns - rowTables.size) { Spacer(modifier = Modifier.weight(1f)) }
            }
        }
        Spacer(modifier = Modifier.height(4.dp))
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(8.dp))
                .background(KsSurfaceSubtle)
                .padding(horizontal = 12.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Text(
                text = "Other Table",
                style = MaterialTheme.typography.labelLarge,
                color = KsTextSecondary,
                modifier = Modifier.weight(1f)
            )
            Box(
                modifier = Modifier
                    .width(96.dp)
                    .height(40.dp)
                    .clip(RoundedCornerShape(6.dp))
                    .background(KsSurfaceElevated)
                    .border(1.dp, KsBorderStrong, RoundedCornerShape(6.dp))
                    .padding(horizontal = 10.dp),
                contentAlignment = Alignment.CenterStart
            ) {
                if (customText.isEmpty()) {
                    Text(text = "No.", style = MaterialTheme.typography.bodyLarge, color = KsTextMuted)
                }
                BasicTextField(
                    value = customText,
                    onValueChange = onCustomTextChange,
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                    cursorBrush = SolidColor(KsGreenPrimary),
                    textStyle = MaterialTheme.typography.bodyLarge.copy(
                        color = KsTextPrimary,
                        fontWeight = FontWeight.Bold,
                        fontSize = 16.sp
                    ),
                    modifier = Modifier.fillMaxWidth()
                )
            }
        }
    }
}

@Composable
private fun OrderMenuPane(
    menu: List<MenuItem>,
    activeStation: StationType,
    quantities: Map<String, Int>,
    columns: Int,
    onStationChange: (StationType) -> Unit,
    onAdd: (MenuItem) -> Unit,
    onRemove: (MenuItem) -> Unit
) {
    Column(modifier = Modifier.fillMaxSize()) {
        // Station tabs
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(8.dp))
                .background(KsSurfaceSubtle)
                .padding(3.dp),
            horizontalArrangement = Arrangement.spacedBy(3.dp)
        ) {
            StationType.entries.forEach { station ->
                val selected = station == activeStation
                val stationQty = menu.filter { it.station == station }.sumOf { quantities[it.id] ?: 0 }
                Row(
                    modifier = Modifier
                        .weight(1f)
                        .height(36.dp)
                        .clip(RoundedCornerShape(6.dp))
                        .background(if (selected) KsSurfaceElevated else Color.Transparent)
                        .clickable { onStationChange(station) },
                    horizontalArrangement = Arrangement.Center,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        text = station.displayName,
                        style = MaterialTheme.typography.labelLarge,
                        fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium,
                        color = if (selected) KsTextPrimary else KsTextSecondary,
                        maxLines = 1
                    )
                    if (stationQty > 0) {
                        Spacer(modifier = Modifier.width(4.dp))
                        StatusCountPill(count = stationQty, textColor = KsGreenText, backgroundColor = KsGreenSurface)
                    }
                }
            }
        }
        Spacer(modifier = Modifier.height(10.dp))

        val stationItems = menu.filter { it.station == activeStation }
        Column(
            modifier = Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(bottom = 10.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            stationItems.chunked(columns).forEach { rowItems ->
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(IntrinsicSize.Min),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    rowItems.forEach { item ->
                        DishTile(
                            item = item,
                            qty = quantities[item.id] ?: 0,
                            onAdd = { onAdd(item) },
                            onRemove = { onRemove(item) },
                            modifier = Modifier.weight(1f).fillMaxHeight()
                        )
                    }
                    repeat(columns - rowItems.size) { Spacer(modifier = Modifier.weight(1f)) }
                }
            }
        }
    }
}

@Composable
private fun DishTile(
    item: MenuItem,
    qty: Int,
    onAdd: () -> Unit,
    onRemove: () -> Unit,
    modifier: Modifier = Modifier
) {
    val orderable = item.maxOrderQuantity > 0
    val stockHint = when {
        !item.isAvailable -> "Unavailable"
        item.portionsLeft == 0 -> "Out of Stock"
        item.portionsLeft != null && item.portionsLeft <= 5 -> "${item.portionsLeft} Left"
        else -> null
    }
    Column(
        modifier = modifier
            .clip(RoundedCornerShape(8.dp))
            .background(if (qty > 0) KsGreenSurface else KsSurfaceElevated)
            .border(1.dp, if (qty > 0) KsGreenPrimary else KsBorder, RoundedCornerShape(8.dp))
            .clickable(enabled = orderable && qty == 0, onClick = onAdd)
            .padding(10.dp)
    ) {
        Text(
            text = item.label,
            style = MaterialTheme.typography.titleSmall,
            fontWeight = FontWeight.SemiBold,
            color = if (orderable || qty > 0) KsTextPrimary else KsTextMuted,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis
        )
        if (stockHint != null) {
            Spacer(modifier = Modifier.height(4.dp))
            Box(
                modifier = Modifier
                    .clip(RoundedCornerShape(4.dp))
                    .background(if (orderable) KsAmberSurface else KsRedSurface)
                    .padding(horizontal = 6.dp, vertical = 2.dp)
            ) {
                Text(
                    text = stockHint,
                    style = MaterialTheme.typography.labelSmall,
                    fontWeight = FontWeight.SemiBold,
                    color = if (orderable) KsAmberText else KsRedText
                )
            }
        }
        Spacer(modifier = Modifier.weight(1f, fill = true))
        Spacer(modifier = Modifier.height(10.dp))
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                text = formatPeso(item.price),
                style = MaterialTheme.typography.labelLarge,
                fontWeight = FontWeight.SemiBold,
                color = KsTextSecondary
            )
            if (qty > 0) {
                SegmentedStepper(qty = qty, canAdd = qty < item.maxOrderQuantity, onMinus = onRemove, onPlus = onAdd)
            } else if (orderable) {
                Text(
                    text = "+ Add",
                    style = MaterialTheme.typography.labelLarge,
                    fontWeight = FontWeight.Bold,
                    color = KsGreenText
                )
            }
        }
    }
}

/** [− | n | +] stepper used on dish tiles and ticket rows. */
@Composable
private fun SegmentedStepper(qty: Int, canAdd: Boolean, onMinus: () -> Unit, onPlus: () -> Unit) {
    Row(
        modifier = Modifier
            .height(32.dp)
            .clip(RoundedCornerShape(6.dp))
            .background(KsSurfaceSubtle)
            .border(1.dp, KsBorderStrong, RoundedCornerShape(6.dp)),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Box(
            modifier = Modifier.width(32.dp).fillMaxHeight().clickable(onClick = onMinus),
            contentAlignment = Alignment.Center
        ) {
            Text(text = "−", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, color = KsTextPrimary)
        }
        Box(
            modifier = Modifier.width(30.dp).fillMaxHeight().background(KsSurfaceElevated),
            contentAlignment = Alignment.Center
        ) {
            Text(text = "$qty", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold, color = KsTextPrimary)
        }
        Box(
            modifier = Modifier.width(32.dp).fillMaxHeight().clickable(enabled = canAdd, onClick = onPlus),
            contentAlignment = Alignment.Center
        ) {
            Text(
                text = "+",
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.Bold,
                color = if (canAdd) KsTextPrimary else KsTextMuted
            )
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun OrderAllergiesPane(
    selectedAllergens: MutableList<String>,
    notes: String,
    onNotesChange: (String) -> Unit
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(vertical = 4.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Allergen.entries.forEach { allergen ->
                val on = allergen.id in selectedAllergens
                Box(
                    modifier = Modifier
                        .height(40.dp)
                        .clip(RoundedCornerShape(20.dp))
                        .background(if (on) KsRedDanger else KsSurfaceElevated)
                        .border(1.dp, if (on) KsRedDanger else KsBorderStrong, RoundedCornerShape(20.dp))
                        .clickable {
                            if (on) selectedAllergens.remove(allergen.id) else selectedAllergens.add(allergen.id)
                        }
                        .padding(horizontal = 16.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Text(
                        text = allergen.label,
                        style = MaterialTheme.typography.labelLarge,
                        fontWeight = if (on) FontWeight.SemiBold else FontWeight.Medium,
                        color = if (on) Color.White else KsTextSecondary
                    )
                }
            }
        }
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(46.dp)
                .clip(RoundedCornerShape(6.dp))
                .background(KsSurfaceElevated)
                .border(1.dp, KsBorderStrong, RoundedCornerShape(6.dp))
                .padding(horizontal = 12.dp),
            contentAlignment = Alignment.CenterStart
        ) {
            if (notes.isEmpty()) {
                Text(
                    text = "Other Allergies or Dietary Notes",
                    style = MaterialTheme.typography.bodyMedium,
                    color = KsTextMuted
                )
            }
            BasicTextField(
                value = notes,
                onValueChange = onNotesChange,
                singleLine = true,
                cursorBrush = SolidColor(KsGreenPrimary),
                textStyle = MaterialTheme.typography.bodyMedium.copy(color = KsTextPrimary),
                modifier = Modifier.fillMaxWidth()
            )
        }
    }
}

@Composable
private fun OrderTicketPane(
    tableNumber: Int?,
    entries: List<MenuItem>,
    quantities: Map<String, Int>,
    onAdd: (MenuItem) -> Unit,
    onRemove: (MenuItem) -> Unit,
    onClear: () -> Unit
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(bottom = 10.dp)
            .clip(RoundedCornerShape(8.dp))
            .background(KsSurface)
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .background(KsSurfaceElevated)
                .padding(horizontal = 14.dp, vertical = 10.dp),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                text = tableNumber?.let { "Table $it" } ?: "Select Table",
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.Bold,
                color = if (tableNumber != null) KsTextPrimary else KsTextMuted
            )
            if (entries.isNotEmpty()) {
                Text(
                    text = "Clear",
                    style = MaterialTheme.typography.labelLarge,
                    fontWeight = FontWeight.SemiBold,
                    color = KsTextSecondary,
                    modifier = Modifier
                        .clip(RoundedCornerShape(5.dp))
                        .clickable(onClick = onClear)
                        .padding(horizontal = 8.dp, vertical = 4.dp)
                )
            }
        }
        if (entries.isEmpty()) {
            Box(modifier = Modifier.fillMaxWidth().padding(24.dp), contentAlignment = Alignment.Center) {
                Text(
                    text = "No Items Yet. Tap a Dish to Add It.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = KsTextMuted
                )
            }
        } else {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = 14.dp, vertical = 10.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                entries.forEach { item ->
                    val qty = quantities[item.id] ?: 0
                    Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = item.label,
                                style = MaterialTheme.typography.bodyLarge,
                                fontWeight = FontWeight.SemiBold,
                                color = KsTextPrimary
                            )
                            Text(
                                text = formatPeso(item.price * qty),
                                style = MaterialTheme.typography.labelLarge,
                                color = KsTextSecondary
                            )
                        }
                        Spacer(modifier = Modifier.width(10.dp))
                        SegmentedStepper(
                            qty = qty,
                            canAdd = qty < item.maxOrderQuantity,
                            onMinus = { onRemove(item) },
                            onPlus = { onAdd(item) }
                        )
                    }
                }
            }
        }
    }
}
