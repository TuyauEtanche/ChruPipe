/** The pages behind the Videos Library: on phones, Back above them (the computer has its menu) */
import { Outlet } from 'react-router-dom'
import { BackButton } from '../../music/BackButton'

export default function LibrarySubpage() {
  return (
    <>
      <div className="md:hidden [&_button]:min-h-11"><BackButton fallback="/library" /></div>
      <Outlet />
    </>
  )
}
