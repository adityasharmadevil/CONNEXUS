package com.aditya.connexus.service;

import com.aditya.connexus.model.PushSubscription;
import com.aditya.connexus.repository.PushSubscriptionRepository;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import nl.martijndwars.webpush.Notification;
import nl.martijndwars.webpush.PushService;
import nl.martijndwars.webpush.Urgency;
import org.bouncycastle.jce.provider.BouncyCastleProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.security.Security;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;

@Service
@RequiredArgsConstructor
@Slf4j
public class PushNotificationService {
    private final PushSubscriptionRepository subscriptions;
    private final ObjectMapper mapper;

    @Value("${app.push.vapid-public-key:}")
    private String publicKey;
    @Value("${app.push.vapid-private-key:}")
    private String privateKey;
    @Value("${app.push.subject:mailto:admin@connexus.example}")
    private String subject;

    static {
        if (Security.getProvider("BC") == null) Security.addProvider(new BouncyCastleProvider());
    }

    @Transactional
    public void saveSubscription(String email, String endpoint, String p256dh, String auth) {
        PushSubscription existing = subscriptions.findByUserEmailAndEndpoint(email, endpoint)
                .orElseGet(() -> new PushSubscription(email, endpoint, p256dh, auth));
        existing.setP256dh(p256dh);
        existing.setAuth(auth);
        subscriptions.save(existing);
    }

    @Transactional
    public void removeSubscription(String email, String endpoint) {
        subscriptions.deleteByUserEmailAndEndpoint(email, endpoint);
    }

    public void incomingCall(String email, String caller, String callType) {
        if (publicKey == null || publicKey.isBlank() || privateKey == null || privateKey.isBlank()) {
            log.debug("Web Push disabled: VAPID keys are not configured");
            return;
        }
        CompletableFuture.runAsync(() -> sendToUser(email, caller, callType));
    }

    private void sendToUser(String email, String caller, String callType) {
        List<PushSubscription> targets = subscriptions.findAllByUserEmail(email);
        if (targets.isEmpty()) return;
        try {
            String payload = mapper.writeValueAsString(Map.of(
                    "title", "Incoming " + ("audio".equals(callType) ? "audio" : "video") + " call",
                    "body", caller + " is calling you on CONNEXUS",
                    "caller", caller,
                    "callType", "audio".equals(callType) ? "audio" : "video",
                    "url", "/dashboard",
                    "tag", "connexus-call-" + caller
            ));
            PushService service = new PushService(publicKey, privateKey, subject);
            for (PushSubscription target : targets) {
                try {
                    Notification notification = new Notification(
                            target.getEndpoint(), target.getP256dh(), target.getAuth(), payload, Urgency.NORMAL);
                    var response = service.send(notification);
                    int status = response.getStatusLine().getStatusCode();
                    if (status == 404 || status == 410) {
                        subscriptions.delete(target);
                    } else if (status < 200 || status >= 300) {
                        log.warn("Push provider returned HTTP {} for a subscription", status);
                    }
                } catch (Exception e) {
                    log.warn("Unable to deliver Web Push notification: {}", e.getMessage());
                }
            }
        } catch (Exception e) {
            log.error("Could not create incoming-call push notification", e);
        }
    }

    public String getPublicKey() {
        return publicKey == null ? "" : publicKey;
    }
}