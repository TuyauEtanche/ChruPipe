import ConnectSettings from '../../connect/ConnectSettings'
import ToggleSwitch from '../../components/ui/ToggleSwitch'

export default function RemoteSettings() {
  return (
    <ConnectSettings Toggle={ToggleSwitch} heading={false} />
  )
}
