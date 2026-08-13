import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '../index.css'
import './sheet.css'
import { Mockup } from './Mockup'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Mockup />
  </StrictMode>,
)
