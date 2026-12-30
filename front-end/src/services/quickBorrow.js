// Legacy API support. The UI creates new requests through itemRequests.js.
// Existing Quick Borrow records remain on the shared board and in message references.
import { api } from './api.js'

// The server sets the ID, requester, status and creation time.
// Throws an ApiError (with the server's message) if the request is rejected.
export const createQuickBorrowRequest = ({
  itemName,
  neededBy,
  neededTime = '',
  borrowDuration,
  approximateArea,
  details,
}) =>
  api('/quick-borrow', {
    method: 'POST',
    body: {
      itemName: itemName.trim(),
      neededBy,
      neededTime,
      borrowDuration: borrowDuration.trim(),
      approximateArea: approximateArea.trim(),
      details: details.trim(),
    },
  })
