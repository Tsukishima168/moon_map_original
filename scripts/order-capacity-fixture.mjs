// 既有記憶體資料表只允許透過商城共用的 RPC 寫入。事件仍交給原測試替身。
import assert from 'node:assert/strict';

export function withOrderCapacity(client) {
  return {
    ...client,
    from(table) {
      const query = client.from(table);
      if (table === 'orders') return { select: query.select?.bind(query) };
      return query;
    },
    rpc(name, args) {
      if (name !== 'insert_order_with_capacity_check') return client.rpc(name, args);
      const row = args.order_payload;
      assert.equal(row.delivery_method, 'pickup');
      assert.equal(row.checkout_site, 'map');
      return {
        maybeSingle: () => client.from('orders').insert(row).select().single(),
      };
    },
  };
}
