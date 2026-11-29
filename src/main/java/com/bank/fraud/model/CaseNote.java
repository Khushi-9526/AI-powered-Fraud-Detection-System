package com.bank.fraud.model;

import jakarta.persistence.*;
import lombok.*;

import java.time.LocalDateTime;

/**
 * CaseNote JPA Entity supporting SOC analyst team collaboration and investigation handoffs.
 */
@Entity
@Table(name = "case_notes")
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class CaseNote {

    @Id
    @Column(length = 64)
    private String id;

    @Column(name = "alert_id", nullable = false, length = 64)
    private String alertId;

    @Column(name = "author_user_id", nullable = false, length = 64)
    private String authorUserId;

    @Column(name = "author_name", nullable = false, length = 128)
    private String authorName;

    @Column(nullable = false, columnDefinition = "TEXT")
    private String content;

    @Column(name = "tag", length = 32)
    private String tag; // INVESTIGATION, ESCALATION, HANDOFF, VERDICT

    @Column(name = "created_at", nullable = false)
    private LocalDateTime createdAt;

    @PrePersist
    public void prePersist() {
        if (this.createdAt == null) {
            this.createdAt = LocalDateTime.now();
        }
    }
}
