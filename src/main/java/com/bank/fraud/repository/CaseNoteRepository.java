package com.bank.fraud.repository;

import com.bank.fraud.model.CaseNote;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

import java.util.List;

@Repository
public interface CaseNoteRepository extends JpaRepository<CaseNote, String> {

    List<CaseNote> findByAlertIdOrderByCreatedAtAsc(String alertId);
}
