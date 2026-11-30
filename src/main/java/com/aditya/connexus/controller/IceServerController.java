package com.aditya.connexus.controller;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Map;

@RestController
public class IceServerController {
    @Value("${app.turn.urls:}")
    private String turnUrls;
    @Value("${app.turn.shared-secret:}")
    private String sharedSecret;
    @Value("${app.turn.credential-ttl-seconds:3600}")
    private long credentialTtlSeconds;
    @Value("${app.turn.username:}")
    private String staticUsername;
    @Value("${app.turn.credential:}")
    private String staticCredential;

    @GetMapping("/api/v1/ice-servers")
    public Map<String, Object> iceServers(@AuthenticationPrincipal Jwt jwt) {
        List<Map<String, Object>> servers = new ArrayList<>();
        servers.add(Map.of("urls", List.of("stun:stun.l.google.com:19302")));
        if (turnUrls != null && !turnUrls.isBlank()) {
            List<String> urls = List.of(turnUrls.split(",")).stream()
                    .map(String::trim).filter(s -> !s.isEmpty()).toList();
            if (!urls.isEmpty() && sharedSecret != null && !sharedSecret.isBlank()) {
                long expiresAt = Instant.now().getEpochSecond() + Math.max(300, Math.min(credentialTtlSeconds, 86400));
                String username = expiresAt + ":" + jwt.getSubject();
                String credential = hmacSha1Base64(sharedSecret, username);
                servers.add(Map.of("urls", urls, "username", username, "credential", credential));
            } else if (!urls.isEmpty() && staticUsername != null && !staticUsername.isBlank()
                    && staticCredential != null && !staticCredential.isBlank()) {
                // Compatibility with TURN providers that issue fixed credentials.
                // Prefer shared-secret REST credentials when the provider supports them.
                servers.add(Map.of("urls", urls, "username", staticUsername, "credential", staticCredential));
            }
        }
        return Map.of("iceServers", servers);
    }

    private static String hmacSha1Base64(String secret, String username) {
        try {
            Mac mac = Mac.getInstance("HmacSHA1");
            mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA1"));
            return Base64.getEncoder().encodeToString(mac.doFinal(username.getBytes(StandardCharsets.UTF_8)));
        } catch (Exception e) {
            throw new IllegalStateException("Could not generate TURN credentials", e);
        }
    }
}