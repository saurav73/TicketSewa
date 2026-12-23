package com.ticketsewa.ticket;

import com.ticketsewa.common.ApiException;
import com.ticketsewa.event.EventStatus;
import com.ticketsewa.order.PurchaseOrder;
import com.ticketsewa.security.CustomUserDetailsService;
import com.ticketsewa.user.Role;
import com.ticketsewa.user.User;
import org.slf4j.*;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.List;

@Service
/**
 * Ticket lifecycle: issues one ticket per paid seat, serves the wallet views,
 * and runs the atomic gate check-in. Check-in flips the ticket
 * {@code VALID -> USED} in a single conditional update; two gates scanning the
 * same QR at once produce exactly one {@code ADMITTED}.
 */
public class TicketService {
  private static final Logger log = LoggerFactory.getLogger(TicketService.class);
  private static final SecureRandom RANDOM = new SecureRandom();
  private static final String ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

  private final TicketRepository tickets;
  private final QrCodeService qr;
  private final CustomUserDetailsService userDetails;

  /**
   * Builds the ticket service from its repository and collaborators.
   *
   * @param tickets repository for issued tickets
   * @param qr service generating the QR code printed on each ticket
   * @param userDetails service resolving the currently authenticated ticket owner
   */
  public TicketService(TicketRepository tickets, QrCodeService qr, CustomUserDetailsService userDetails) {
    this.tickets = tickets;
    this.qr = qr;
    this.userDetails = userDetails;
  }

  /** Public view of a ticket with its gate check-in status. */
  public record TicketDto(Long id, String code, String eventTitle, String tierName,
                          String venue, String city, String startsAt, String status) {
    static TicketDto of(Ticket t) {
      return new TicketDto(t.getId(), t.getCode(), t.getEvent().getTitle(), t.getTier().getName(),
          t.getEvent().getVenue(), t.getEvent().getCity(),
          t.getEvent().getStartsAt().toString(), t.getStatus().name());
    }
  }

  /** Issues one ticket per unit in a PAID order. Called once per order. */
  @Transactional
  public List<Ticket> issueTickets(PurchaseOrder order) {
    var issued = new ArrayList<Ticket>();
    for (int i = 0; i < order.getQuantity(); i++) {
      issued.add(tickets.save(Ticket.builder()
          .order(order).holder(order.getUser())
          .event(order.getEvent()).tier(order.getTier())
          .code(newCode()).build()));
    }
    log.info("Issued {} tickets for order {}", issued.size(), order.getId());
    return issued;
  }

  /** Lists the ticket holder's tickets, newest first. */
  public List<TicketDto> myTickets(String email) {
    User u = userDetails.loadDomainUser(email);
    return tickets.findByHolderIdOrderByCreatedAtDesc(u.getId()).stream().map(TicketDto::of).toList();
  }

  /**
   * Renders the ticket's check-in code as a PNG QR for the wallet. The
   * holder or an admin may download it; anyone else gets a forbidden error.
   */
  public byte[] qrPng(String email, Long ticketId) {
    User u = userDetails.loadDomainUser(email);
    Ticket t = tickets.findById(ticketId).orElseThrow(() -> ApiException.notFound("Ticket not found"));
    if (!t.getHolder().getId().equals(u.getId()) && u.getRole() != Role.ADMIN)
      throw ApiException.forbidden("Not your ticket");
    return qr.png("TICKETSEWA:" + t.getCode());
  }

  /** The outcome shown on a gate device for one scanned ticket. */
  public record CheckinResult(String code, String eventTitle, String tierName,
                              String holderName, String status, String message) {}

  /**
   * Gate check-in. Only the event's organizer (or admin) may scan.
   * The atomic VALID->USED flip guarantees a ticket is admitted once,
   * even if two gates scan it at the same instant.
   */
  @Transactional
  public CheckinResult checkIn(String email, String code) {
    if (code == null || code.isBlank()) throw ApiException.badRequest("Ticket code is required");
    User me = userDetails.loadDomainUser(email);
    Ticket t = tickets.findByCode(code.trim().toUpperCase())
        .orElseThrow(() -> ApiException.notFound("Unknown ticket code"));
    boolean ownsEvent = t.getEvent().getOrganizer().getId().equals(me.getId());
    if (!ownsEvent && me.getRole() != Role.ADMIN)
      throw ApiException.forbidden("Only the event organizer can check in tickets");
    if (t.getStatus() == TicketStatus.USED)
      return new CheckinResult(t.getCode(), t.getEvent().getTitle(), t.getTier().getName(),
          t.getHolder().getName(), "ALREADY_USED", "Ticket was already used");
    if (t.getStatus() != TicketStatus.VALID)
      return new CheckinResult(t.getCode(), t.getEvent().getTitle(), t.getTier().getName(),
          t.getHolder().getName(), t.getStatus().name(), "Ticket is not valid");
    // Cancelling an event stops new orders but left already-issued tickets
    // VALID, so the gate still admitted holders to a cancelled event and
    // burned the ticket to USED. Refuse without flipping the status, so
    // the ticket stays VALID for refund handling.
    if (t.getEvent().getStatus() == EventStatus.CANCELLED)
      return new CheckinResult(t.getCode(), t.getEvent().getTitle(), t.getTier().getName(),
          t.getHolder().getName(), "CANCELLED", "Event was cancelled");

    int updated = tickets.checkIn(t.getCode(), TicketStatus.VALID, TicketStatus.USED, java.time.Instant.now());
    if (updated == 0)
      return new CheckinResult(t.getCode(), t.getEvent().getTitle(), t.getTier().getName(),
          t.getHolder().getName(), "ALREADY_USED", "Ticket was just used at another gate");
    log.info("Checked in ticket {} by {}", t.getCode(), email);
    return new CheckinResult(t.getCode(), t.getEvent().getTitle(), t.getTier().getName(),
        t.getHolder().getName(), "ADMITTED", "Welcome in!");
  }

  private String newCode() {
    var sb = new StringBuilder("TS-");
    for (int i = 0; i < 8; i++) sb.append(ALPHABET.charAt(RANDOM.nextInt(ALPHABET.length())));
    return sb.toString();
  }
}
