import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../services/api.js';

export default function PaymentReturn() {
  const orderId = useSearchParams()[0].get('orderId');
  const [order, setOrder] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    setError('');
    try {
      if (orderId) await api('/payments/skipcash/verify', { orderId: Number(orderId) }).catch((e) => {
        if (!e.message.includes('outside sandbox mode')) throw e;
      });
      setOrder(await api(`/payments/${Number(orderId)}`));
    } catch (e) {
      setError(e.message);
    }
  }, [orderId]);
  useEffect(() => { load(); }, [load]);
  return (
    <div className="card">
      <h2>Payment result</h2>
      {error && <p className="error">{error}</p>}
      {order && (
        <>
          <p>Extended Website Audit · {((order.amount || 0) / 100).toFixed(2)} {order.currency}</p>
          <p>Order #{order.id} · Transaction: {order.payments?.[0]?.transactionId || `order${order.id}`}</p>
          {order.orderStatus === 'PAID' && <p>Payment successful. Payment status verified.</p>}
          {order.orderStatus === 'PENDING' && <p>Payment is being processed. Refresh to check the latest verified status.</p>}
          {order.orderStatus === 'FAILED' && <p>Payment unsuccessful. Please retry the payment.</p>}
          {order.orderStatus === 'CANCELLED' && <p>Payment was cancelled.</p>}
          {order.orderStatus === 'REJECTED' && <p>Payment was rejected. Please retry the payment.</p>}
          {order.orderStatus === 'REFUNDED' && <p>This payment has been refunded.</p>}
        </>
      )}
      <button onClick={load}>Refresh status</button> <Link to="/orders">Back to orders</Link>
    </div>
  );
}
