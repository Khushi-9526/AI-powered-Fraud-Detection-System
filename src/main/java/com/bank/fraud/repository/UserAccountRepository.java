package com.bank.fraud.repository;

import com.bank.fraud.model.UserAccount;
import com.bank.fraud.model.UserRole;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

import java.util.Optional;

@Repository
public interface UserAccountRepository extends JpaRepository<UserAccount, String> {

    Optional<UserAccount> findByUsernameIgnoreCase(String username);

    Optional<UserAccount> findByAccountNumber(String accountNumber);

    Optional<UserAccount> findByUsernameIgnoreCaseOrAccountNumber(String username, String accountNumber);

    boolean existsByRole(UserRole role);

    boolean existsByUsernameIgnoreCase(String username);

    boolean existsByAccountNumber(String accountNumber);
}
