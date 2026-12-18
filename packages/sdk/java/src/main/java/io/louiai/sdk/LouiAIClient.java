package io.louiai.sdk;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;

/**
 * LouiAI Java SDK for Intelligent Banking-as-a-Service (iBaaS) Integration.
 */
public class LouiAIClient {
    private final String baseUrl;
    private final String apiKey;
    private final String tenantId;
    private final HttpClient httpClient;

    public LouiAIClient(String baseUrl, String apiKey, String tenantId) {
        this.baseUrl = baseUrl.replaceAll("/+$", "");
        this.apiKey = apiKey;
        this.tenantId = tenantId;
        this.httpClient = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(10))
                .build();
    }

    public String getAccounts(String customerId) throws Exception {
        String path = customerId == null ? "/api/v1/accounts" : "/api/v1/accounts?customerId=" + customerId;
        return send("GET", path, null, null);
    }

    public String getBalance(String accountId) throws Exception {
        return send("GET", "/api/v1/accounts/" + accountId + "/balance", null, null);
    }

    public String aiChat(String customerId, String message, String language) throws Exception {
        String json = String.format(
                "{\"customerId\":\"%s\",\"message\":\"%s\",\"language\":\"%s\"}",
                customerId, message.replace("\"", "\\\""), language == null ? "en" : language
        );
        return send("POST", "/api/v1/ai/chat", json, null);
    }

    public String send(String method, String path, String jsonBody, String idempotencyKey) throws Exception {
        HttpRequest.Builder builder = HttpRequest.newBuilder()
                .uri(URI.create(baseUrl + path))
                .timeout(Duration.ofSeconds(15))
                .header("Content-Type", "application/json")
                .header("X-API-Key", apiKey);

        if (tenantId != null) builder.header("X-Tenant-Id", tenantId);
        if (idempotencyKey != null) builder.header("Idempotency-Key", idempotencyKey);

        if ("POST".equalsIgnoreCase(method)) {
            builder.POST(HttpRequest.BodyPublishers.ofString(jsonBody == null ? "{}" : jsonBody));
        } else {
            builder.GET();
        }

        HttpResponse<String> response = httpClient.send(builder.build(), HttpResponse.BodyHandlers.ofString());
        if (response.statusCode() >= 400) {
            throw new RuntimeException("LouiAI API Error " + response.statusCode() + ": " + response.body());
        }
        return response.body();
    }
}
