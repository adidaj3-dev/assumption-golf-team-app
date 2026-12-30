import { PHOTOS } from '../theme.js'
import './login.css'

export default function LoginScreen({ children }) {
  const { url, position } = PHOTOS.teeShot
  return (
    <div className="login">
      <div className="login-photo" style={{ backgroundImage: `url(${url})`, backgroundPosition: position }} />
      <div className="login-box">{children}</div>
    </div>
  )
}
