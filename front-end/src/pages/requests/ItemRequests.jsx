import { Navigate, useSearchParams } from 'react-router-dom'
import CreateItemRequest from './CreateItemRequest'
import RequestDetail from './RequestDetail'

// Request creation and detail. The community list lives on the shared board.
// Keep existing query URLs working for saved links and message references.
function ItemRequests() {
  const [searchParams] = useSearchParams()
  const requestId = searchParams.get('request')

  if (searchParams.has('new')) return <CreateItemRequest />
  if (requestId) return <RequestDetail key={requestId} requestId={requestId} />
  return <Navigate to="/requests-board" replace />
}

export default ItemRequests
