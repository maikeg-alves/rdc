# Read-only PowerShell.MCP diagnostics. Does not attach to or modify user consoles.
$module = Get-Module -ListAvailable -Name PowerShell.MCP | Sort-Object Version -Descending | Select-Object -First 1
$proxy = $null
if ($module) {
    Import-Module PowerShell.MCP -ErrorAction Stop
    $proxy = Get-MCPProxyPath
}
$terminal = @(Get-Process -Name WindowsTerminal -ErrorAction SilentlyContinue)
$shells = @(Get-Process -Name pwsh -ErrorAction SilentlyContinue)
[pscustomobject]@{
    moduleInstalled = [bool]$module
    moduleVersion = if ($module) { $module.Version.ToString() } else { $null }
    proxyPath = $proxy
    proxyExists = [bool]($proxy -and (Test-Path -LiteralPath $proxy))
    windowsTerminalRunning = $terminal.Count -gt 0
    pwshProcessCount = $shells.Count
    existingConsoleConnected = 'unknown'
    note = 'Importing the module does not connect RDC to an existing tab; requires MCP client bridge and explicit session selection.'
} | ConvertTo-Json -Depth 3
