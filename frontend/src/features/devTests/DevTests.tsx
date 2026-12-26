/** /dev-tests, in the development copy only (issue #234) */
import { Link } from 'react-router-dom'
import { useAuth } from '../../components/auth/AuthGate'
import GuidedChecks from './GuidedChecks'
import TestRuns from './TestRuns'

export default function DevTests() {
  const { user } = useAuth()
  return (
    <div className="mx-auto w-full max-w-2xl space-y-6 p-4 text-sm text-neutral-300">
      <h1 className="text-2xl font-bold text-primary">Tests</h1>
      {user.isAdmin ? (
        <>
          <TestRuns />
          <GuidedChecks />
          <p><Link to="/dev-tests/lock-sound" className="text-red-400 hover:underline">iPhone test: sound when locked</Link></p>
        </>
      ) : <p>Only an admin can see the test results.</p>}
    </div>
  )
}
