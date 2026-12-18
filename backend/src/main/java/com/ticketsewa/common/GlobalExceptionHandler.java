package com.ticketsewa.common;

import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;

import java.util.Map;

/**
 * Turns internal failures into clean API error responses. Domain problems
 * ({@code ApiException}) keep their status code, bean-validation failures
 * surface the first field error as a 400, and malformed requests (unreadable
 * JSON, a non-numeric id in the path) return the same
 * {@code {"error", "status"}} shape instead of Spring's default error body.
 */
@RestControllerAdvice
public class GlobalExceptionHandler {

  /** Maps a domain ApiException to its status code with a JSON error body. */
  @ExceptionHandler(ApiException.class)
  public ResponseEntity<Map<String, Object>> handleApi(ApiException e) {
    return ResponseEntity.status(e.getStatus())
        .body(Map.of("error", e.getMessage(), "status", e.getStatus()));
  }

  /** Maps a bean-validation failure to a 400 carrying the first field error. */
  @ExceptionHandler(MethodArgumentNotValidException.class)
  public ResponseEntity<Map<String, Object>> handleValidation(MethodArgumentNotValidException e) {
    String msg = e.getBindingResult().getFieldErrors().stream()
        .map(f -> f.getField() + ": " + f.getDefaultMessage())
        .findFirst().orElse("Validation failed");
    return ResponseEntity.badRequest().body(Map.of("error", msg, "status", 400));
  }

  /**
   * Maps an unreadable request body (malformed JSON, an unknown enum value,
   * a badly formatted date) to a 400 in the documented error shape; without
   * this, Spring's default body made the frontend show a bare "Bad Request".
   * Parser internals are not leaked to the client.
   */
  @ExceptionHandler(HttpMessageNotReadableException.class)
  public ResponseEntity<Map<String, Object>> handleUnreadable(HttpMessageNotReadableException e) {
    return ResponseEntity.badRequest()
        .body(Map.of("error", "Malformed request body", "status", 400));
  }

  /** Maps a path/query value of the wrong type (e.g. GET /api/events/abc) to a 400 in the documented error shape. */
  @ExceptionHandler(MethodArgumentTypeMismatchException.class)
  public ResponseEntity<Map<String, Object>> handleTypeMismatch(MethodArgumentTypeMismatchException e) {
    return ResponseEntity.badRequest()
        .body(Map.of("error", "Invalid value for '" + e.getName() + "'", "status", 400));
  }
}
