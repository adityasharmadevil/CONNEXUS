package com.aditya.connexus.repository;

import com.aditya.connexus.model.PushSubscription;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.Optional;

public interface PushSubscriptionRepository extends JpaRepository<PushSubscription, Long> {
    List<PushSubscription> findAllByUserEmail(String userEmail);
    Optional<PushSubscription> findByUserEmailAndEndpoint(String userEmail, String endpoint);
    void deleteByUserEmailAndEndpoint(String userEmail, String endpoint);
}