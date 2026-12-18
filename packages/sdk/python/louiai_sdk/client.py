"""LouiAI Official Python SDK for Intelligent Banking-as-a-Service (iBaaS)."""
from __future__ import annotations
import json
import urllib.request
from typing import Any, Dict, Optional


class LouiAIClient:
    def __init__(
        self,
        base_url: str,
        api_key: Optional[str] = None,
        access_token: Optional[str] = None,
        tenant_id: Optional[str] = None,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.access_token = access_token
        self.tenant_id = tenant_id

    def _request(
        self, method: str, path: str, body: Optional[Dict[str, Any]] = None, extra_headers: Optional[Dict[str, str]] = None
    ) -> Dict[str, Any]:
        headers: Dict[str, str] = {"Content-Type": "application/json"}
        if self.api_key:
            headers["X-API-Key"] = self.api_key
        if self.access_token:
            headers["Authorization"] = f"Bearer {self.access_token}"
        if self.tenant_id:
            headers["X-Tenant-Id"] = self.tenant_id
        if extra_headers:
            headers.update(extra_headers)

        data = json.dumps(body).encode("utf-8") if body is not None else None
        req = urllib.request.Request(f"{self.base_url}{path}", data=data, headers=headers, method=method)
        with urllib.request.urlopen(req, timeout=15) as resp:
            return json.loads(resp.read().decode("utf-8"))

    def list_accounts(self, customer_id: Optional[str] = None) -> Dict[str, Any]:
        qs = f"?customerId={customer_id}" if customer_id else ""
        return self._request("GET", f"/api/v1/accounts{qs}")

    def get_balance(self, account_id: str) -> Dict[str, Any]:
        return self._request("GET", f"/api/v1/accounts/{account_id}/balance")

    def validate_payment(self, payload: Dict[str, Any], idempotency_key: str) -> Dict[str, Any]:
        return self._request(
            "POST",
            "/api/v1/payments/validate",
            body=payload,
            extra_headers={"Idempotency-Key": idempotency_key},
        )

    def authorize_payment(self, payment_intent_id: str, customer_id: str, pin: str) -> Dict[str, Any]:
        return self._request(
            "POST",
            "/api/v1/payments/authorize",
            body={
                "paymentIntentId": payment_intent_id,
                "customerId": customer_id,
                "pin": pin,
                "explicitConfirmation": True,
            },
        )

    def execute_payment(self, payment_intent_id: str, idempotency_key: str) -> Dict[str, Any]:
        return self._request(
            "POST",
            "/api/v1/payments/execute",
            body={"paymentIntentId": payment_intent_id},
            extra_headers={"Idempotency-Key": idempotency_key},
        )

    def ai_chat(self, customer_id: str, message: str, language: str = "en") -> Dict[str, Any]:
        return self._request(
            "POST",
            "/api/v1/ai/chat",
            body={"customerId": customer_id, "message": message, "language": language},
        )
