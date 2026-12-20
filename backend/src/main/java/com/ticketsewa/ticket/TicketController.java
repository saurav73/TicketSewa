package com.ticketsewa.ticket;

import org.springframework.http.*;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.core.userdetails.UserDetails;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api")
/**
 * Ticket-facing endpoints: the buyer's wallet and QR PNGs, plus the gate
 * check-in used by organizers. All routes are owner-scoped by JWT.
 */
public class TicketController {
  private final TicketService tickets;

  /**
   * Builds the ticket endpoints around the ticket service that issues and looks up tickets.
   *
   * @param tickets ticket service used by every endpoint in this controller
   */
  public TicketController(TicketService tickets) {
    this.tickets = tickets;
  }

  /** Lists the authenticated buyer's tickets (their wallet).
       * @param me the authenticated buyer
       * @return the buyer's tickets */
  @GetMapping("/tickets/mine")
  public List<TicketService.TicketDto> mine(@AuthenticationPrincipal UserDetails me) {
    return tickets.myTickets(me.getUsername());
  }

  /** Owner: the ticket's QR code as a PNG image. */
  @GetMapping("/tickets/{id}/qr")
  public ResponseEntity<byte[]> qr(@AuthenticationPrincipal UserDetails me, @PathVariable Long id) {
    return ResponseEntity.ok()
        .contentType(MediaType.IMAGE_PNG)
        .body(tickets.qrPng(me.getUsername(), id));
  }

  /** Gate check-in: scan (or type) a ticket code. Organizer of the event only. */
  @PostMapping("/checkin")
  public TicketService.CheckinResult checkIn(@AuthenticationPrincipal UserDetails me,
                                            @RequestBody Map<String, String> body) {
    // A JSON null body reaches here as body == null; dereferencing it
    // NPE'd into a 500 before TicketService's blank-code guard could
    // return the documented 400 (same fix as the payment Map bodies).
    return tickets.checkIn(me.getUsername(), body == null ? null : body.get("code"));
  }
}
