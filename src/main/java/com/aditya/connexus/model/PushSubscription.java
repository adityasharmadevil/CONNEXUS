package com.aditya.connexus.model;

import jakarta.persistence.*;

@Entity
@Table(name = "push_subscriptions",
       uniqueConstraints = @UniqueConstraint(name = "uk_push_user_endpoint", columnNames = {"user_email", "endpoint"}))
public class PushSubscription {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "user_email", nullable = false, length = 320)
    private String userEmail;

    @Column(nullable = false, length = 2048)
    private String endpoint;

    @Column(name = "p256dh_key", nullable = false, length = 512)
    private String p256dh;

    @Column(name = "auth_key", nullable = false, length = 512)
    private String auth;

    protected PushSubscription() {}

    public PushSubscription(String userEmail, String endpoint, String p256dh, String auth) {
        this.userEmail = userEmail;
        this.endpoint = endpoint;
        this.p256dh = p256dh;
        this.auth = auth;
    }

    public Long getId() { return id; }
    public String getUserEmail() { return userEmail; }
    public String getEndpoint() { return endpoint; }
    public String getP256dh() { return p256dh; }
    public String getAuth() { return auth; }
    public void setP256dh(String p256dh) { this.p256dh = p256dh; }
    public void setAuth(String auth) { this.auth = auth; }
}