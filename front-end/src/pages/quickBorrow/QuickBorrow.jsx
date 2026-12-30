import { Navigate } from 'react-router-dom'

// Keep saved links working. The authenticated Requests form handles every new request.
function QuickBorrow() {
  return <Navigate to="/requests?new" replace />
}

export default QuickBorrow
