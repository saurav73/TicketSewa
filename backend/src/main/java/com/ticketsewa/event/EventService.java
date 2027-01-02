package com.ticketsewa.event;

import com.ticketsewa.common.ApiException;
import com.ticketsewa.security.CustomUserDetailsService;
import com.ticketsewa.user.User;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.List;

@Service
/**
 * Organizer-side event management: creating events with ticket tiers and
 * cancelling them (which stops further sales; seats held by unpaid orders
 * are released only when those orders expire). Broadcasts tier inventory
 * changes so the SSE seat stream stays live.
 */
public class EventService {
  private final EventRepository events;
  private final TicketTierRepository tiers;
  private final CustomUserDetailsService userDetails;
  private final SeatBroadcaster seats;

  /**
   * Builds the event service from its data and supporting services.
   *
   * @param events repository for event records
   * @param tiers repository for ticket tiers belonging to events
   * @param userDetails service resolving the currently authenticated organizer
   * @param seats broadcaster pushing live seat-availability updates to clients
   */
  public EventService(EventRepository events, TicketTierRepository tiers,
                      CustomUserDetailsService userDetails, SeatBroadcaster seats) {
    this.events = events;
    this.tiers = tiers;
    this.userDetails = userDetails;
    this.seats = seats;
  }

  /** Input for one ticket tier when creating an event. */
  // priceNpr is capped so price x max order quantity (10) can never
  // overflow the int amountNpr: an uncapped Rs. 300,000,000 tier made a
  // 10-ticket order's amount wrap negative and go to eSewa as such.
  // quantity is capped for the same reason: reserveSeats checks
  // quantitySold + qty <= quantityTotal in int arithmetic, so a tier
  // near Integer.MAX_VALUE seats would wrap that sum negative and the
  // conditional update would keep reserving past the tier's total.
  // 1,000,000 seats is far beyond any real venue.
  public record TierInput(@NotBlank @Size(max = 255) String name,
                          @Min(0) @Max(100_000_000) int priceNpr,
                          @Min(1) @Max(1_000_000) int quantity) {}
  /** Request body for creating an event; at least one valid tier is required (nested tier fields are validated too). */
  public record CreateEventRequest(
      // Description is a TEXT column (64KB): cap it well under that so an
      // overlong paste is a clean 400 instead of a database insert error.
      @NotBlank @Size(max = 255) String title, @Size(max = 10_000) String description,
      @NotBlank @Size(max = 255) String venue, @NotBlank @Size(max = 255) String city,
      @NotNull LocalDateTime startsAt, LocalDateTime endsAt,
      @Size(max = 255) String bannerUrl, @NotNull @Size(min = 1) @Valid List<TierInput> tiers) {}

  /** Public view of a ticket tier, including remaining seats. */
  public record TierDto(Long id, String name, int priceNpr, int quantityTotal, int quantitySold, int remaining) {
    static TierDto of(TicketTier t) {
      return new TierDto(t.getId(), t.getName(), t.getPriceNpr(), t.getQuantityTotal(), t.getQuantitySold(), t.getRemaining());
    }
  }
  /** Public view of an event with its tiers, safe to expose on the public API. */
  public record EventDto(Long id, String title, String description, String venue, String city,
                         LocalDateTime startsAt, LocalDateTime endsAt, String bannerUrl,
                         String status, String organizerName, List<TierDto> tiers) {
    static EventDto of(Event e, List<TierDto> tiers) {
      return new EventDto(e.getId(), e.getTitle(), e.getDescription(), e.getVenue(), e.getCity(),
          e.getStartsAt(), e.getEndsAt(), e.getBannerUrl(), e.getStatus().name(),
          e.getOrganizer().getName(), tiers);
    }
  }

  /** Lists published events, soonest first, with tiers sorted by price. */
  public Page<EventDto> published(Pageable pageable) {
    return events.findByStatusOrderByStartsAtAsc(EventStatus.PUBLISHED, pageable)
        .map(e -> EventDto.of(e, tiers.findByEventIdOrderByPriceNprAsc(e.getId()).stream().map(TierDto::of).toList()));
  }

  /**
   * Returns a single published event. Unpublished, cancelled, or missing
   * events all look like "not found" so internal status never leaks.
   */
  public EventDto getPublished(Long id) {
    Event e = events.findById(id).orElseThrow(() -> ApiException.notFound("Event not found"));
    if (e.getStatus() != EventStatus.PUBLISHED) throw ApiException.notFound("Event not found");
    return EventDto.of(e, tiers.findByEventIdOrderByPriceNprAsc(id).stream().map(TierDto::of).toList());
  }

  /**
   * Creates an event (immediately published) with its ticket tiers.
   * Organizers and admins only; rejects events scheduled in the past
   * or ending at or before their start time.
   */
  @Transactional
  @PreAuthorize("hasAnyRole('ORGANIZER','ADMIN')")
  public EventDto create(String email, CreateEventRequest req) {
    User org = userDetails.loadDomainUser(email);
    if (req.startsAt().isBefore(LocalDateTime.now()))
      throw ApiException.badRequest("Event must start in the future");
    if (req.endsAt() != null && !req.endsAt().isAfter(req.startsAt()))
      throw ApiException.badRequest("Event must end after it starts");
    Event e = events.save(Event.builder()
        .organizer(org).title(req.title().trim()).description(req.description())
        .venue(req.venue().trim()).city(req.city().trim())
        .startsAt(req.startsAt()).endsAt(req.endsAt())
        .bannerUrl(req.bannerUrl()).status(EventStatus.PUBLISHED).build());
    List<TierDto> dtos = req.tiers().stream()
        .map(t -> tiers.save(TicketTier.builder().event(e)
            .name(t.name().trim()).priceNpr(t.priceNpr()).quantityTotal(t.quantity()).build()))
        .map(TierDto::of).toList();
    return EventDto.of(e, dtos);
  }

  /**
   * Cancels an event. The owning organizer or any admin may cancel; anyone
   * else gets a forbidden error.
   */
  @Transactional
  @PreAuthorize("hasAnyRole('ORGANIZER','ADMIN')")
  public void cancel(String email, Long id) {
    Event e = events.findById(id).orElseThrow(() -> ApiException.notFound("Event not found"));
    User me = userDetails.loadDomainUser(email);
    if (me.getRole() != com.ticketsewa.user.Role.ADMIN && !e.getOrganizer().getId().equals(me.getId()))
      throw ApiException.forbidden("Not your event");
    e.setStatus(EventStatus.CANCELLED);
  }

  /** Lists the events owned by the given organizer, newest first. */
  public List<EventDto> myEvents(String email) {
    User me = userDetails.loadDomainUser(email);
    return events.findByOrganizerIdOrderByStartsAtDesc(me.getId()).stream()
        .map(e -> EventDto.of(e, tiers.findByEventIdOrderByPriceNprAsc(e.getId()).stream().map(TierDto::of).toList()))
        .toList();
  }

  /** Broadcast fresh seat counts after every reservation/release. */
  public void broadcastSeats(Long eventId) {
    var dtos = tiers.findByEventIdOrderByPriceNprAsc(eventId).stream().map(TierDto::of).toList();
    seats.broadcast(eventId, dtos);
  }

  /**
   * Opens a server-sent-events stream of live seat counts for the event.
   * Only published events are subscribable; a current snapshot is pushed
   * immediately so the client never waits for the first update.
   */
  public org.springframework.web.servlet.mvc.method.annotation.SseEmitter subscribeSeats(Long eventId) {
    // sanity: event must exist and be published
    getPublished(eventId);
    var emitter = seats.subscribe(eventId);
    // send current snapshot immediately so the client never waits
    broadcastSeats(eventId);
    return emitter;
  }
}
