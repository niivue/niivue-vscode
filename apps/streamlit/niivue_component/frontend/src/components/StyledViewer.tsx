import { Container, GuiSwitch, ImageDrop, Menu, StatusBar, type AppProps } from '@niivue/react'
import { useStreamlitNiivue } from '../hooks/useStreamlitNiivue'
import { StreamlitArgs } from '../types'

interface StyledViewerProps {
  args: StreamlitArgs
}

export const StyledViewer = ({ args }: StyledViewerProps) => {
  const appProps = useStreamlitNiivue(args)

  return <GuiSwitch appProps={appProps} Page={Page} />
}

const Page = ({ appProps }: { appProps: AppProps }) => {
  return (
    <ImageDrop>
      <div className="flex flex-col h-full bg-gray-900">
        <Menu {...appProps} />
        <Container {...appProps} />
        <StatusBar {...appProps} />
      </div>
    </ImageDrop>
  )
}
