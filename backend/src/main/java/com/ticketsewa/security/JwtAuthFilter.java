package com.ticketsewa.security;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.core.userdetails.UserDetails;
import org.springframework.security.core.userdetails.UsernameNotFoundException;
import org.springframework.security.web.authentication.WebAuthenticationDetailsSource;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;

/**
 * Stateless JWT authentication filter. On each request it extracts the Bearer
 * token, validates it, and installs the authenticated principal into the
 * security context so downstream endpoints see a logged-in user.
 */
@Component
public class JwtAuthFilter extends OncePerRequestFilter {
  private final JwtService jwt;
  private final CustomUserDetailsService userDetails;

  /**
   * Builds the JWT authentication filter from the token service and the user-details service.
   *
   * @param jwt service parsing and validating the bearer token on each request
   * @param userDetails service loading the account named by a valid token
   */
  public JwtAuthFilter(JwtService jwt, CustomUserDetailsService userDetails) {
    this.jwt = jwt;
    this.userDetails = userDetails;
  }

  /**
   * Validates the Bearer token (if present) and installs the principal into
   * the security context; requests without a token pass through
   * unauthenticated so the public paths still work.
   */
  @Override
  protected void doFilterInternal(HttpServletRequest req, HttpServletResponse res, FilterChain chain)
      throws ServletException, IOException {
    String header = req.getHeader("Authorization");
    if (header != null && header.startsWith("Bearer ")) {
      String token = header.substring(7);
      if (jwt.isValid(token) && SecurityContextHolder.getContext().getAuthentication() == null) {
        try {
          String email = jwt.extractEmail(token);
          UserDetails ud = userDetails.loadUserByUsername(email);
          var auth = new UsernamePasswordAuthenticationToken(ud, null, ud.getAuthorities());
          auth.setDetails(new WebAuthenticationDetailsSource().buildDetails(req));
          SecurityContextHolder.getContext().setAuthentication(auth);
        } catch (UsernameNotFoundException e) {
          // A still-valid token for an account that no longer exists (DB
          // reset/reseed, account removed) must not 500 every request,
          // public paths included: pass through unauthenticated so
          // protected paths answer 401/403 and public ones still work.
        }
      }
    }
    chain.doFilter(req, res);
  }
}
