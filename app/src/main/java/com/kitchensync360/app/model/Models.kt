package com.kitchensync360.app.model

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import com.kitchensync360.app.BuildConfig
import java.time.Instant
import java.time.OffsetDateTime

const val DEMO_RESTAURANT_ID = "rest_demo_001"

/** Demonstration default; change UNACKNOWLEDGED_TIMEOUT_SECONDS in app/build.gradle.kts. */
val UNACKNOWLEDGED_TIMEOUT_SECONDS: Long = BuildConfig.UNACKNOWLEDGED_TIMEOUT_SECONDS

enum class AppRole(val id: String, val label: String) {
    CONTROLLER("controller", "Dashboard (Controller)"),
    KITCHEN("kitchen", "Kitchen Station"),
    WAITER("waiter", "Waiter");

    companion object {
        fun fromId(value: String): AppRole =
            entries.firstOrNull { it.id.equals(value.trim(), ignoreCase = true) } ?: CONTROLLER
    }
}

enum class StationType(val id: String, val displayName: String) {
    GRILL("grill", "Grill"),
    FRYER("fryer", "Fryer"),
    PASTRY("pastry", "Pastry"),
    BAR("bar", "Bar");

    companion object {
        fun fromId(value: String): StationType =
            entries.firstOrNull { it.id.equals(value.trim(), ignoreCase = true) } ?: GRILL
    }
}

/** Common allergens staff can tick when taking an order (same ids as the database check). */
enum class Allergen(val id: String, val label: String) {
    PEANUTS("peanuts", "Peanuts"),
    TREE_NUTS("tree_nuts", "Tree Nuts"),
    SEAFOOD("seafood", "Seafood"),
    SHELLFISH("shellfish", "Shellfish"),
    DAIRY("dairy", "Dairy"),
    EGGS("eggs", "Eggs"),
    SOY("soy", "Soy"),
    WHEAT("wheat", "Wheat"),
    GLUTEN("gluten", "Gluten");

    companion object {
        fun labelFor(id: String): String =
            entries.firstOrNull { it.id == id }?.label ?: id.replace('_', ' ').replaceFirstChar { it.uppercase() }
    }
}

/** Kitchen status of one station's part of an order: the three kitchen buttons. */
enum class KitchenStatus(val id: String, val label: String) {
    PENDING("pending", "Pending"),
    PREPARING("preparing", "Preparing"),
    READY("ready", "Ready to Serve")
}

private val pesoFormat = java.text.DecimalFormat("#,##0.00")

/** ₱1,234.50 */
fun formatPeso(amount: Double): String = "₱" + pesoFormat.format(amount)

enum class OrderStatus(val id: String, val displayName: String) {
    PREPARING("preparing", "Preparing"),
    READY("ready", "Ready"),
    ACKNOWLEDGED("acknowledged", "Acknowledged"),
    PICKED_UP("picked_up", "Picked Up"),
    CANCELED("canceled", "Canceled");

    companion object {
        fun fromId(value: String): OrderStatus =
            entries.firstOrNull { it.id.equals(value.trim(), ignoreCase = true) } ?: PREPARING
    }
}

enum class ItemStatus(val id: String, val displayName: String) {
    PENDING("pending", "Pending"),
    PREPARING("preparing", "Preparing"),
    READY("ready", "Ready");

    companion object {
        fun fromId(value: String): ItemStatus =
            entries.firstOrNull { it.id.equals(value.trim(), ignoreCase = true) } ?: PENDING
    }
}

enum class StationSummaryState(val label: String) {
    NOT_REQUIRED("Not Required"),
    PENDING("Pending"),
    PREPARING("Preparing"),
    READY("Ready")
}

data class MenuItem(
    val id: String,
    val label: String,
    val station: StationType,
    val price: Double = 0.0,
    val prepMinutes: Int = 10,
    val isAvailable: Boolean = true,
    /** How many more portions current stock allows; null when stock is not tracked. */
    val portionsLeft: Int? = null
) {
    /** Most of this item that can be added to one order (0 = cannot be ordered now). */
    val maxOrderQuantity: Int
        get() = when {
            !isAvailable -> 0
            portionsLeft == null -> 20
            else -> portionsLeft.coerceIn(0, 20)
        }
}

/** A row of the menu_catalog view (prices and live availability from the database). */
@Serializable
data class MenuCatalogDto(
    val id: String,
    val label: String,
    val station: String,
    val price: Double = 0.0,
    @SerialName("prep_minutes") val prepMinutes: Int = 10,
    @SerialName("is_available") val isAvailable: Boolean = true,
    @SerialName("sort_order") val sortOrder: Int = 0,
    @SerialName("portions_left") val portionsLeft: Int? = null
) {
    fun toMenuItem() = MenuItem(id, label, StationType.fromId(station), price, prepMinutes, isAvailable, portionsLeft)
}

@Serializable
data class IngredientDto(
    val id: String,
    val name: String,
    val unit: String,
    val stock: Double,
    @SerialName("low_stock_level") val lowStockLevel: Double = 0.0
) {
    val isLow: Boolean get() = stock <= lowStockLevel
    val stockLabel: String
        get() = (if (stock % 1.0 == 0.0) stock.toLong().toString() else "%.2f".format(stock).trimEnd('0').trimEnd('.')) + " " + unit
}

/** Fallback menu (on-device demo engine, or before the cloud menu loads). Mirrors supabase/migrations. */
object PresetMenu {
    val items: List<MenuItem> = listOf(
        // Grill Station
        MenuItem("grill_chicken", "Grilled Chicken", StationType.GRILL, 285.0, 18),
        MenuItem("grill_salmon", "Pan-Seared Salmon", StationType.GRILL, 495.0, 16),
        MenuItem("grill_burger", "Beef Burger", StationType.GRILL, 325.0, 14),
        MenuItem("grill_pasta", "Herb Charred Pasta", StationType.GRILL, 265.0, 12),
        // Fryer Station
        MenuItem("fryer_fries", "French Fries", StationType.FRYER, 125.0, 7),
        MenuItem("fryer_onion_rings", "Onion Rings", StationType.FRYER, 145.0, 8),
        MenuItem("fryer_croquettes", "Potato Croquettes", StationType.FRYER, 155.0, 9),
        MenuItem("fryer_calamari", "Crispy Calamari", StationType.FRYER, 245.0, 10),
        // Pastry Station
        MenuItem("pastry_choco_cake", "Chocolate Cake", StationType.PASTRY, 165.0, 5),
        MenuItem("pastry_cheesecake", "New York Cheesecake", StationType.PASTRY, 185.0, 5),
        MenuItem("pastry_apple_tart", "Warm Apple Tart", StationType.PASTRY, 155.0, 8),
        // Bar Station
        MenuItem("bar_iced_tea", "House Iced Tea", StationType.BAR, 85.0, 3),
        MenuItem("bar_lemonade", "Fresh Lemonade", StationType.BAR, 95.0, 4),
        MenuItem("bar_coffee", "Brewed Coffee", StationType.BAR, 90.0, 4),
        MenuItem("bar_mango_shake", "Mango Shake", StationType.BAR, 140.0, 5),
        MenuItem("bar_soft_drink", "Soft Drink", StationType.BAR, 70.0, 1),
        MenuItem("bar_water", "Bottled Water", StationType.BAR, 45.0, 1)
    )

    fun byStation(station: StationType): List<MenuItem> =
        items.filter { it.station == station }
}

data class PresetDemoAccount(
    val userId: String,
    val email: String,
    val password: String,
    val role: AppRole,
    val displayName: String,
    val description: String
)

object PresetAccounts {
    /** Shared demo password: set only in debug builds (see app/build.gradle.kts); empty in release. */
    val DEFAULT_DEMO_PASSWORD: String = BuildConfig.DEMO_PASSWORD

    val accounts = listOf(
        PresetDemoAccount(
            userId = "11111111-1111-1111-1111-111111111111",
            email = "controller@kitchensync360.com",
            password = DEFAULT_DEMO_PASSWORD,
            role = AppRole.CONTROLLER,
            displayName = "Central Controller",
            description = "Takes orders with prices and allergies, monitors every station and wait time, shows low stock."
        ),
        PresetDemoAccount(
            userId = "22222222-2222-2222-2222-222222222222",
            email = "kitchen@kitchensync360.com",
            password = DEFAULT_DEMO_PASSWORD,
            role = AppRole.KITCHEN,
            displayName = "Kitchen Station Staff",
            description = "Grill, Fryer, Pastry and Bar stations: set each order to Pending, Preparing or Ready to Serve."
        ),
        PresetDemoAccount(
            userId = "33333333-3333-3333-3333-333333333333",
            email = "waiter@kitchensync360.com",
            password = DEFAULT_DEMO_PASSWORD,
            role = AppRole.WAITER,
            displayName = "Assigned Waiter",
            description = "Receives phone & Wear OS watch notifications, acknowledges ready alerts, confirms pickup."
        )
    )
}

@Serializable
data class UserProfileDto(
    val id: String,
    val email: String,
    @SerialName("restaurant_id") val restaurantId: String = DEMO_RESTAURANT_ID,
    val role: String,
    @SerialName("display_name") val displayName: String = ""
) {
    val appRole: AppRole get() = AppRole.fromId(role)
}

@Serializable
data class OrderDto(
    val id: String,
    @SerialName("order_number") val orderNumber: Int,
    @SerialName("restaurant_id") val restaurantId: String = DEMO_RESTAURANT_ID,
    @SerialName("table_number") val tableNumber: Int,
    @SerialName("assigned_waiter_id") val assignedWaiterId: String? = null,
    val status: String,
    @SerialName("created_at") val createdAt: String,
    @SerialName("ready_at") val readyAt: String? = null,
    @SerialName("acknowledged_at") val acknowledgedAt: String? = null,
    @SerialName("picked_up_at") val pickedUpAt: String? = null,
    @SerialName("canceled_at") val canceledAt: String? = null,
    @SerialName("updated_at") val updatedAt: String? = null,
    @SerialName("total_amount") val totalAmount: Double = 0.0,
    val allergens: List<String> = emptyList(),
    @SerialName("allergy_notes") val allergyNotes: String? = null,
    @SerialName("preparing_at") val preparingAt: String? = null,
    @SerialName("estimated_ready_at") val estimatedReadyAt: String? = null,
    /** Present only when fetched with an embedded select; not persisted separately. */
    @SerialName("order_items") val embeddedItems: List<OrderItemDto>? = null
) {
    val orderStatus: OrderStatus get() = OrderStatus.fromId(status)
    val preparingAtMillis: Long? get() = preparingAt?.let { parseIsoMillis(it) }
    val estimatedReadyAtMillis: Long? get() = estimatedReadyAt?.let { parseIsoMillis(it) }
    val canceledAtMillis: Long? get() = canceledAt?.let { parseIsoMillis(it) }

    /** "Peanuts · Dairy · No pork", or null when the guest declared no allergies. */
    val allergySummary: String?
        get() {
            val parts = allergens.map { Allergen.labelFor(it) } + listOfNotNull(allergyNotes?.trim()?.takeIf { it.isNotEmpty() })
            return parts.takeIf { it.isNotEmpty() }?.joinToString(" · ")
        }

    val createdAtMillis: Long get() = parseIsoMillis(createdAt)
    val readyAtMillis: Long? get() = readyAt?.let { parseIsoMillis(it) }
    val acknowledgedAtMillis: Long? get() = acknowledgedAt?.let { parseIsoMillis(it) }
    val pickedUpAtMillis: Long? get() = pickedUpAt?.let { parseIsoMillis(it) }
}

@Serializable
data class OrderItemDto(
    val id: String,
    @SerialName("order_id") val orderId: String,
    @SerialName("restaurant_id") val restaurantId: String = DEMO_RESTAURANT_ID,
    @SerialName("menu_item_id") val menuItemId: String,
    @SerialName("menu_label") val menuLabel: String,
    val quantity: Int,
    val station: String,
    val status: String,
    @SerialName("created_at") val createdAt: String? = null,
    @SerialName("ready_at") val readyAt: String? = null,
    @SerialName("updated_at") val updatedAt: String? = null,
    @SerialName("unit_price") val unitPrice: Double = 0.0,
    @SerialName("preparing_at") val preparingAt: String? = null
) {
    val stationType: StationType get() = StationType.fromId(station)
    val lineTotal: Double get() = unitPrice * quantity
    val itemStatus: ItemStatus get() = ItemStatus.fromId(status)
}

@Serializable
data class CreateOrderItemPayload(
    @SerialName("menu_item_id") val menuItemId: String,
    @SerialName("menu_label") val menuLabel: String,
    val quantity: Int,
    val station: String
)

data class OrderWithItems(
    val order: OrderDto,
    val items: List<OrderItemDto>
) {
    val displayOrderNumber: String
        get() = "#${order.orderNumber.toString().padStart(3, '0')}"

    fun itemsForStation(station: StationType): List<OrderItemDto> =
        items.filter { it.stationType == station }

    fun stationSummary(station: StationType): StationSummaryState {
        val stationItems = itemsForStation(station)
        if (stationItems.isEmpty()) return StationSummaryState.NOT_REQUIRED
        val allReady = stationItems.all { it.itemStatus == ItemStatus.READY }
        if (allReady) return StationSummaryState.READY
        val anyStarted = stationItems.any {
            it.itemStatus == ItemStatus.PREPARING || it.itemStatus == ItemStatus.READY
        }
        return if (anyStarted) StationSummaryState.PREPARING else StationSummaryState.PENDING
    }

    fun readyElapsedSeconds(nowEpochMillis: Long): Long {
        if (order.orderStatus != OrderStatus.READY) return 0L
        val readyMs = order.readyAtMillis ?: return 0L
        return ((nowEpochMillis - readyMs) / 1000L).coerceAtLeast(0L)
    }

    fun isUnacknowledgedOverdue(
        nowEpochMillis: Long,
        timeoutSeconds: Long = UNACKNOWLEDGED_TIMEOUT_SECONDS
    ): Boolean {
        if (order.orderStatus != OrderStatus.READY) return false
        return readyElapsedSeconds(nowEpochMillis) >= timeoutSeconds
    }

    /**
     * Waiting-time tracker: seconds spent (so far) Pending, Preparing and Waiting to Serve.
     * Phases that have not started are omitted; the last entry is the running one while open.
     */
    fun waitPhases(nowEpochMillis: Long): List<WaitPhase> {
        val created = order.createdAtMillis
        val preparing = order.preparingAtMillis
        val ready = order.readyAtMillis
        val end = order.pickedUpAtMillis ?: order.canceledAtMillis ?: nowEpochMillis
        val open = order.orderStatus != OrderStatus.PICKED_UP && order.orderStatus != OrderStatus.CANCELED
        fun secs(from: Long, to: Long) = ((to - from) / 1000L).coerceAtLeast(0L)
        val phases = mutableListOf(
            WaitPhase("Pending", secs(created, preparing ?: ready ?: end), open && preparing == null && ready == null)
        )
        if (preparing != null) phases += WaitPhase("Preparing", secs(preparing, ready ?: end), open && ready == null)
        if (ready != null) phases += WaitPhase("Waiting to Serve", secs(ready, end), open)
        return phases
    }

    /** Seconds until the estimated ready time (negative when late); null when not cooking or unknown. */
    fun secondsUntilEstimatedReady(nowEpochMillis: Long): Long? {
        if (order.orderStatus != OrderStatus.PREPARING) return null
        val est = order.estimatedReadyAtMillis ?: return null
        return (est - nowEpochMillis) / 1000L
    }

    /** Kitchen status of this station's part of the order (null when the station has no items). */
    fun kitchenStatus(station: StationType): KitchenStatus? = when (stationSummary(station)) {
        StationSummaryState.NOT_REQUIRED -> null
        StationSummaryState.PENDING -> KitchenStatus.PENDING
        StationSummaryState.PREPARING -> KitchenStatus.PREPARING
        StationSummaryState.READY -> KitchenStatus.READY
    }

    val canCancel: Boolean
        get() = order.orderStatus in setOf(
            OrderStatus.PREPARING,
            OrderStatus.READY,
            OrderStatus.ACKNOWLEDGED
        )
}

data class WaitPhase(val label: String, val seconds: Long, val active: Boolean)

enum class ConnectionMode(val label: String) {
    SUPABASE_CLOUD("Supabase Cloud"),
    LOCAL_DEMO("On-Device Demo Engine")
}

enum class SyncStatus(val label: String) {
    CONNECTED("Connected"),
    SYNCING("Syncing..."),
    RECONNECTING("Reconnecting..."),
    DISCONNECTED("Connection Error")
}

/**
 * Parses backend timestamps. PostgREST returns offsets such as "+00:00"
 * ("2026-11-16T12:00:00.123456+00:00"), which Instant.parse rejects on Android 8-13
 * (java.time there predates JDK 12). OffsetDateTime accepts both "+00:00" and "Z".
 */
fun parseIsoMillis(isoString: String): Long {
    val value = isoString.trim()
    return try {
        OffsetDateTime.parse(value).toInstant().toEpochMilli()
    } catch (_: Exception) {
        try {
            Instant.parse(value).toEpochMilli()
        } catch (_: Exception) {
            System.currentTimeMillis()
        }
    }
}
