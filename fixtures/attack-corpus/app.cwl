# Cross-pillar attack-corpus app: one CWL, Convert emits Hono, Secure enforces.
module attack_corpus;
use urlencoded;

mcp server "orders" {
  tool lookup_order(order_id: string(max=20) required) -> json;
  tool refund(order_id: string(max=20) required, amount: int(max=500)) -> json;
}

@route GET "/me"
handler me {
  effects: auth.require cookie sid;
  return { ok: true };
}

@route POST "/transfer"
handler transfer {
  effects: auth.require cookie sid, csrf.verify cookie csrf;
  body to;
  return { ok: true, to: to };
}

@route GET "/search"
handler search {
  effects: rate.limit rpm 5;
  return { ok: true };
}

@route POST "/chat"
handler chat {
  effects: none;
  body message: string(max=200) required;
  ai model "support-bot" untrusted(message) tools(lookup_order, refund max=1) noleak(card_number, api_key);
  return { ok: true };
}
