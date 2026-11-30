package com.aditya.connexus.controller;

import com.aditya.connexus.service.PushNotificationService;
import com.fasterxml.jackson.databind.JsonNode;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.net.URI;
import java.util.Map;

@RestController
@RequestMapping("/api/v1/push")
@RequiredArgsConstructor
public class PushController {
    private final PushNotificationService pushService;

    @GetMapping("/public-key")
    public ResponseEntity<Map<String, String>> publicKey() {
        String key = pushService.getPublicKey();
        if (key.isBlank()) return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
                .body(Map.of("message", "Web Push is not configured on the server"));
        return ResponseEntity.ok(Map.of("publicKey", key));
    }

    @PostMapping("/subscribe")
    public ResponseEntity<Map<String, String>> subscribe(@AuthenticationPrincipal Jwt jwt,
                                                          @Valid @RequestBody JsonNode body) {
        String endpoint = requiredText(body, "endpoint");
        String p256dh = requiredText(body.path("keys"), "p256dh");
        String auth = requiredText(body.path("keys"), "auth");
        URI uri = URI.create(endpoint);
        if (!"https".equalsIgnoreCase(uri.getScheme()) || uri.getHost() == null || !isTrustedPushHost(uri.getHost())) {
            return ResponseEntity.badRequest().body(Map.of("message", "Subscription endpoint must use a supported browser push provider"));
        }
        if (endpoint.length() > 2048 || p256dh.length() > 512 || auth.length() > 512) {
            return ResponseEntity.badRequest().body(Map.of("message", "Subscription data is too large"));
        }
        pushService.saveSubscription(jwt.getSubject(), endpoint, p256dh, auth);
        return ResponseEntity.ok(Map.of("message", "Push notifications enabled"));
    }

    @DeleteMapping("/subscribe")
    public ResponseEntity<Map<String, String>> unsubscribe(@AuthenticationPrincipal Jwt jwt,
                                                            @RequestBody JsonNode body) {
        String endpoint = requiredText(body, "endpoint");
        pushService.removeSubscription(jwt.getSubject(), endpoint);
        return ResponseEntity.ok(Map.of("message", "Push notifications disabled"));
    }

    private static boolean isTrustedPushHost(String host) {
        String value = host.toLowerCase(java.util.Locale.ROOT);
        return value.equals("fcm.googleapis.com")
                || value.endsWith(".push.services.mozilla.com")
                || value.equals("push.services.mozilla.com")
                || value.endsWith(".push.apple.com")
                || value.equals("push.apple.com")
                || value.endsWith(".notify.windows.com")
                || value.equals("notify.windows.com")
                || value.equals("push.samsung.com");
    }

    @ExceptionHandler(IllegalArgumentException.class)
    public ResponseEntity<Map<String, String>> badRequest(IllegalArgumentException error) {
        return ResponseEntity.badRequest().body(Map.of("message", error.getMessage()));
    }

    private static String requiredText(JsonNode node, String field) {
        String value = node.path(field).asText("").trim();
        if (value.isBlank()) throw new IllegalArgumentException("Missing subscription field: " + field);
        return value;
    }
}