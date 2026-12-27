package com.ticketsewa.order;

import com.ticketsewa.common.ApiException;
import com.ticketsewa.event.*;
import com.ticketsewa.payment.EsewaProperties;
import com.ticketsewa.payment.EsewaService;
import com.ticketsewa.security.CustomUserDetailsService;
import com.ticketsewa.ticket.TicketService;
import com.ticketsewa.user.User;
import jakarta.validation.constraints.*;
import org.slf4j.*;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.interceptor.TransactionAspectSupport;
import org.springframework.transaction.support.TransactionTemplate;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import java.util.UUID;

@Service
/**
 * Order lifecycle: idempotent order creation (client-supplied idempotency key)
 * with a 30-minute seat reservation, eSewa payment verification guarded by a
 * pessimistic order lock so duplicate callbacks can't double-issue tickets,
 * and a {@code @Scheduled} job that releases seats on unpaid orders every minute.
 */
public class OrderService {
  private static final Logger log = LoggerFactory.getLogger(OrderService.class);
  private static final long RESERVATION_MINUTES = 30;

  private final PurchaseOrderRepository orders;
  private final TicketTierRepository tiers;
  private final EventRepository events;
  private final CustomUserDetailsService userDetails;
  private final EventService eventService;
  private final EsewaService esewa;
  private final TicketService tickets;
  private final PlatformTransactionManager txManager;

  /**
   * Builds the order service from its repositories and collaborators. Orders are placed
   * inside explicit transactions (via {@code txManager}) so seat holds and order rows
   * commit or roll back together.
   *
   * @param orders repository for purchase orders
   * @param tiers repository for ticket tiers being bought
   * @param events repository for the events being booked
   * @param userDetails service resolving the currently authenticated buyer
   * @param eventService service re-checking event and seat state during checkout
   * @param esewa service building and verifying eSewa payment requests
   * @param tickets service issuing tickets once an order is paid
   * @param txManager transaction manager for atomic order placement
   */
  public OrderService(PurchaseOrderRepository orders, TicketTierRepository tiers,
                      EventRepository events, CustomUserDetailsService userDetails,
                      EventService eventService, EsewaService esewa, TicketService tickets,
                      PlatformTransactionManager txManager) {
    this.orders = orders;
    this.tiers = tiers;
    this.events = events;
    this.userDetails = userDetails;
    this.eventService = eventService;
    this.esewa = esewa;
    this.tickets = tickets;
    this.txManager = txManager;
  }

  /**
   * Request body for creating an order. The idempotency key makes retried
   * requests return the original order instead of reserving seats twice.
   */
  public record CreateOrderRequest(@NotNull Long eventId, @NotNull Long tierId,
                                   @Min(1) @Max(10) int quantity, @Size(max = 255) String idempotencyKey) {}
  /** Public view of an order, safe to expose to the buying user. */
  public record OrderDto(String id, Long eventId, String eventTitle, Long tierId, String tierName,
                         int quantity, int amountNpr, String status, Instant createdAt) {
    static OrderDto of(PurchaseOrder o) {
      return new OrderDto(o.getId(), o.getEvent().getId(), o.getEvent().getTitle(),
          o.getTier().getId(), o.getTier().getName(), o.getQuantity(),
          o.getAmountNpr(), o.getStatus().name(), o.getCreatedAt());
    }
  }
  /** The eSewa redirect parameters a buyer lands back with after paying. */
  public record VerifyRequest(@NotBlank String oid, @NotBlank String amt,
                              @NotBlank @Size(max = 255) String refId) {}

  /**
   * Creates a PENDING order and atomically reserves seats.
   * The idempotency key makes double-clicks and retried requests safe:
   * the same key returns the original order instead of creating another.
   */
  @Transactional
  public OrderDto createOrder(String email, CreateOrderRequest req) {
    if (req.idempotencyKey() != null && !req.idempotencyKey().isBlank()) {
      var existing = orders.findByIdempotencyKey(req.idempotencyKey());
      if (existing.isPresent()) {
        // Idempotency keys are client-chosen, so another buyer can replay
        // someone else's key: only the owner gets the original order back,
        // anyone else gets a conflict that reveals nothing about it.
        if (!existing.get().getUser().getEmail().equalsIgnoreCase(email))
          throw ApiException.conflict("Order already exists");
        return OrderDto.of(existing.get());
      }
    }
    User user = userDetails.loadDomainUser(email);
    Event event = events.findById(req.eventId()).orElseThrow(() -> ApiException.notFound("Event not found"));
    if (event.getStatus() != EventStatus.PUBLISHED) throw ApiException.badRequest("Event is not on sale");
    // Published events stay PUBLISHED after they end, so without this an
    // order could reserve and pay for seats at an event that is already
    // over. Multi-day events remain on sale until endsAt (door sales);
    // single-day events (no endsAt) close at startsAt.
    var saleEndsAt = event.getEndsAt() != null ? event.getEndsAt() : event.getStartsAt();
    if (!saleEndsAt.isAfter(java.time.LocalDateTime.now()))
      throw ApiException.badRequest("Event has already ended");
    TicketTier tier = tiers.findById(req.tierId()).orElseThrow(() -> ApiException.notFound("Ticket tier not found"));
    if (!tier.getEvent().getId().equals(event.getId())) throw ApiException.badRequest("Tier does not belong to this event");

    // Atomic conditional UPDATE: 1 = seats reserved, 0 = not enough left.
    if (tiers.reserveSeats(tier.getId(), req.quantity()) == 0)
      throw ApiException.conflict("Not enough seats left in this tier");

    try {
      PurchaseOrder order = orders.save(PurchaseOrder.builder()
          .user(user).event(event).tier(tier)
          .quantity(req.quantity())
          .amountNpr(tier.getPriceNpr() * req.quantity())
          .idempotencyKey(req.idempotencyKey() != null && !req.idempotencyKey().isBlank()
              ? req.idempotencyKey() : UUID.randomUUID().toString())
          .build());
      eventService.broadcastSeats(event.getId());
      log.info("Order {} created: {}x tier {} (reserved)", order.getId(), req.quantity(), tier.getId());
      return OrderDto.of(order);
    } catch (DataIntegrityViolationException e) {
      // Lost a race on the idempotency key: this transaction rolls back
      // (the seat reservation with it) and we return the winner's order
      // loaded in a fresh transaction.
      TransactionAspectSupport.currentTransactionStatus().setRollbackOnly();
      var freshTx = new TransactionTemplate(txManager);
      freshTx.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
      return freshTx.execute(s -> orders.findByIdempotencyKey(req.idempotencyKey())
          .filter(o -> o.getUser().getEmail().equalsIgnoreCase(email))
          .map(OrderDto::of)
          .orElseThrow(() -> ApiException.conflict("Order already exists")));
    }
  }

  /**
   * Builds the eSewa payment form for a pending order. Only the owning buyer
   * may start payment; non-pending orders are rejected.
   */
  public Map<String, Object> paymentForm(String email, String orderId) {
    PurchaseOrder o = getOwnedOrder(email, orderId);
    if (o.getStatus() != OrderStatus.PENDING) throw ApiException.badRequest("Order is not payable");
    assertEventPayable(o);
    return Map.of("paymentUrl", esewa.paymentUrl(), "fields", esewa.buildPaymentForm(o), "order", OrderDto.of(o));
  }

  /**
   * An order can outlive its event: created while on sale, then the event
   * is cancelled (or ends) inside the 30-minute hold. createOrder rejects
   * new orders in both cases, but payment could still be started for the
   * existing one, charging the buyer for tickets the gate will refuse.
   * Guard the two payment-start paths (eSewa form, demo pay); verification
   * is deliberately not guarded, because by then eSewa has taken the money
   * and the issued ticket is the buyer's refund record.
   */
  private void assertEventPayable(PurchaseOrder o) {
    Event event = o.getEvent();
    if (event.getStatus() != EventStatus.PUBLISHED)
      throw ApiException.badRequest("Event is not on sale");
    var saleEndsAt = event.getEndsAt() != null ? event.getEndsAt() : event.getStartsAt();
    if (!saleEndsAt.isAfter(java.time.LocalDateTime.now()))
      throw ApiException.badRequest("Event has already ended");
  }

  /**
   * Verifies an eSewa redirect (?oid &amt &refId) and issues tickets.
   * Idempotent: replayed callbacks for an already-PAID order return success
   * without creating duplicate tickets. Serialized per order via a
   * pessimistic lock, and the esewaRefId unique constraint is the final guard.
   */
  @Transactional
  public OrderDto verifyPayment(String email, VerifyRequest req) {
    PurchaseOrder o = orders.findByIdForUpdate(req.oid())
        .orElseThrow(() -> ApiException.notFound("Order not found"));
    assertOwner(email, o);
    if (o.getStatus() == OrderStatus.PAID) {
      log.info("Replayed verification for paid order {}", o.getId());
      return OrderDto.of(o);
    }
    if (o.getStatus() != OrderStatus.PENDING)
      throw ApiException.badRequest("Order is no longer payable");
    // eSewa echoes amt as a decimal (e.g. "1500.0") and a tampered redirect
    // can carry anything; Integer.parseInt threw NumberFormatException (500)
    // on both. Compare as BigDecimal so "1500.0" matches 1500, and treat an
    // unparseable amount as the mismatch it is.
    BigDecimal paidAmt;
    try {
      paidAmt = new BigDecimal(req.amt().trim());
    } catch (NumberFormatException e) {
      throw ApiException.badRequest("Amount mismatch");
    }
    if (paidAmt.compareTo(BigDecimal.valueOf(o.getAmountNpr())) != 0)
      throw ApiException.badRequest("Amount mismatch");

    if (!esewa.verify(req.amt(), req.oid(), req.refId())) {
      markFailed(o);
      throw ApiException.badRequest("Payment could not be verified with eSewa");
    }
    // Unique constraint on esewaRefId is the final guard: the same eSewa
    // transaction can never pay two orders. A reused refId (the same
    // redirect replayed against a second order) hit that constraint as
    // an unhandled DataIntegrityViolationException — a 500 after eSewa
    // had confirmed — instead of a clean conflict; the transaction
    // rolls back, so the second order stays PENDING and unpaid.
    o.setEsewaRefId(req.refId());
    o.setStatus(OrderStatus.PAID);
    o.setPaidAt(Instant.now());
    try {
      orders.saveAndFlush(o);
    } catch (DataIntegrityViolationException e) {
      throw ApiException.conflict("Payment reference already used");
    }
    tickets.issueTickets(o);
    log.info("Order {} paid, {} tickets issued", o.getId(), o.getQuantity());
    return OrderDto.of(o);
  }

  /** Buyer returned from eSewa's failure URL: release the held seats. */
  @Transactional
  public void markFailedByBuyer(String email, String orderId) {
    if (orderId == null || orderId.isBlank()) throw ApiException.badRequest("Order id is required");
    PurchaseOrder o = orders.findByIdForUpdate(orderId)
        .orElseThrow(() -> ApiException.notFound("Order not found"));
    assertOwner(email, o);
    if (o.getStatus() == OrderStatus.PENDING) markFailed(o);
  }

  private void markFailed(PurchaseOrder o) {
    o.setStatus(OrderStatus.FAILED);
    tiers.releaseSeats(o.getTier().getId(), o.getQuantity());
    eventService.broadcastSeats(o.getEvent().getId());
    log.info("Order {} failed, seats released", o.getId());
  }

  /** Demo mode: simulate a successful eSewa callback end-to-end without
   * leaving the app or needing merchant credentials. */
  @Transactional
  public OrderDto demoPay(String email, String orderId, EsewaProperties props) {
    if (orderId == null || orderId.isBlank()) throw ApiException.badRequest("Order id is required");
    if (!props.isDemoMode()) throw ApiException.forbidden("Demo payments are disabled");
    PurchaseOrder o = orders.findByIdForUpdate(orderId)
        .orElseThrow(() -> ApiException.notFound("Order not found"));
    assertOwner(email, o);
    if (o.getStatus() == OrderStatus.PAID) return OrderDto.of(o);
    if (o.getStatus() != OrderStatus.PENDING) throw ApiException.badRequest("Order is no longer payable");
    assertEventPayable(o);
    o.setEsewaRefId("DEMO-" + UUID.randomUUID().toString().substring(0, 8).toUpperCase());
    o.setStatus(OrderStatus.PAID);
    o.setPaidAt(Instant.now());
    tickets.issueTickets(o);
    log.info("Order {} paid via DEMO flow", o.getId());
    return OrderDto.of(o);
  }

  /** Expire stale PENDING reservations so seats return to inventory. */
  @Scheduled(fixedDelay = 60_000)
  @Transactional
  public void expireStaleOrders() {
    var cutoff = Instant.now().minus(RESERVATION_MINUTES, ChronoUnit.MINUTES);
    var stale = orders.findByStatusAndCreatedAtBefore(OrderStatus.PENDING, cutoff);
    for (var o : stale) {
      o.setStatus(OrderStatus.EXPIRED);
      tiers.releaseSeats(o.getTier().getId(), o.getQuantity());
      eventService.broadcastSeats(o.getEvent().getId());
      log.info("Order {} expired, seats released", o.getId());
    }
  }

  /** Lists the buyer's orders, newest first. */
  public List<OrderDto> myOrders(String email) {
    User u = userDetails.loadDomainUser(email);
    return orders.findByUserIdOrderByCreatedAtDesc(u.getId()).stream().map(OrderDto::of).toList();
  }

  /**
   * Returns one of the buyer's orders. Other buyers' orders (and missing
   * ones) all look like "not found" so order ownership never leaks.
   */
  public OrderDto get(String email, String orderId) {
    return OrderDto.of(getOwnedOrder(email, orderId));
  }

  private PurchaseOrder getOwnedOrder(String email, String orderId) {
    PurchaseOrder o = orders.findById(orderId).orElseThrow(() -> ApiException.notFound("Order not found"));
    assertOwner(email, o);
    return o;
  }

  private void assertOwner(String email, PurchaseOrder o) {
    if (!o.getUser().getEmail().equalsIgnoreCase(email))
      throw ApiException.forbidden("Not your order");
  }
}
