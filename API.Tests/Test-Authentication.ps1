# Requires PowerShell 7 and a running API backed by a disposable PostgreSQL database.
param(
    [Parameter(Mandatory)] [uri] $BaseUrl,
    [switch] $SkipCertificateCheck
)

$ErrorActionPreference = 'Stop'
$session = [Microsoft.PowerShell.Commands.WebRequestSession]::new()
$email = "dot-test-$([guid]::NewGuid().ToString('N'))@example.com"
$password = "Test!$([guid]::NewGuid().ToString('N'))"

function Invoke-Api {
    param(
        [string] $Path,
        [int] $ExpectedStatus,
        [string] $Method = 'GET',
        [hashtable] $Body,
        [string] $CsrfToken
    )

    [void] $session.Headers.Remove('X-CSRF-TOKEN')
    $request = @{
        Uri = [uri]::new($BaseUrl, $Path)
        Method = $Method
        WebSession = $session
        SkipHttpErrorCheck = $true
        SkipCertificateCheck = $SkipCertificateCheck
    }
    if ($null -ne $Body) {
        $request.ContentType = 'application/json'
        $request.Body = ConvertTo-Json -InputObject $Body -Depth 5 -Compress
    }
    if ($CsrfToken) {
        $request.Headers = @{ 'X-CSRF-TOKEN' = $CsrfToken }
    }

    $response = Invoke-WebRequest @request
    if ($response.StatusCode -ne $ExpectedStatus) {
        throw "$Method $Path returned $($response.StatusCode). Expected $ExpectedStatus."
    }

    return $response
}

$readiness = Invoke-Api /api/health/ready 200
if ($readiness.Content -ne 'Healthy') {
    throw 'The public readiness route did not report Healthy.'
}

$null = Invoke-Api /api/auth/me 401
$anonymousConversationPath = "/api/conversations/$([guid]::NewGuid())"
$anonymousMessage = @{ requestId = [guid]::NewGuid(); content = 'Anonymous message' }
$null = Invoke-Api "$anonymousConversationPath/messages" 401 POST $anonymousMessage
$null = Invoke-Api "$anonymousConversationPath/messages/stream" 401 POST $anonymousMessage
$credentials = @{ email = $email; password = $password }
$null = Invoke-Api /api/auth/register 400 POST $credentials

$csrf = (Invoke-Api /api/auth/csrf 200).Content | ConvertFrom-Json
$null = Invoke-Api /api/auth/register 201 POST $credentials $csrf.token
$null = Invoke-Api /api/auth/register 409 POST @{ email = $email.ToUpperInvariant(); password = $password } $csrf.token
$null = Invoke-Api /api/auth/login 401 POST @{ email = $email; password = 'WrongPassword!' } $csrf.token
$null = Invoke-Api /api/auth/login 204 POST $credentials $csrf.token

$account = (Invoke-Api /api/auth/me 200).Content | ConvertFrom-Json
if ($account.email -ne $email -or !$account.id -or $account.PSObject.Properties['passwordHash']) {
    throw 'The current-user response must contain the signed-in account ID and email only.'
}

$null = Invoke-Api /api/auth/logout 400 POST
$csrf = (Invoke-Api /api/auth/csrf 200).Content | ConvertFrom-Json
$null = Invoke-Api /api/conversations 400 POST
$conversation = (Invoke-Api /api/conversations 201 POST @{} $csrf.token).Content | ConvertFrom-Json
$conversationPath = "/api/conversations/$($conversation.id)"
$invalidMessage = @{ requestId = [guid]::NewGuid(); content = ' ' }
$oversizedMessage = @{ requestId = [guid]::NewGuid(); content = ('x' * 12001) }
foreach ($route in @('messages', 'messages/stream')) {
    $oversizedResponse = Invoke-Api "$conversationPath/$route" 400 POST $oversizedMessage $csrf.token
    if ($oversizedResponse.Content -notmatch 'Shorten your message to 12,000 characters or fewer') {
        throw "The $route route did not report the message length limit."
    }
}
$rejectedMessage = Invoke-Api "$conversationPath/messages/stream" 400 POST $invalidMessage $csrf.token
if ($rejectedMessage.Content -notmatch 'A request ID and message content are required') {
    throw 'The authenticated stream request did not reach conversation message validation.'
}
$transcript = (Invoke-Api $conversationPath 200).Content | ConvertFrom-Json
$null = Invoke-Api "$($conversationPath)?limit=0" 400
$null = Invoke-Api "$($conversationPath)?before=0" 400
$history = (Invoke-Api /api/conversations 200).Content | ConvertFrom-Json
if (!$conversation.id -or $transcript.id -ne $conversation.id -or $transcript.turns.Count -ne 0 -or
    $null -ne $transcript.nextBefore -or
    $history.id -notcontains $conversation.id) {
    throw 'The new conversation must appear in history and have an empty transcript.'
}

$null = Invoke-Api /api/auth/logout 204 POST @{} $csrf.token
$null = Invoke-Api /api/auth/me 401
$otherCsrf = (Invoke-Api /api/auth/csrf 200).Content | ConvertFrom-Json
$otherCredentials = @{ email = "dot-test-$([guid]::NewGuid().ToString('N'))@example.com"; password = $password }
$null = Invoke-Api /api/auth/register 201 POST $otherCredentials $otherCsrf.token
$null = Invoke-Api /api/auth/login 204 POST $otherCredentials $otherCsrf.token
$otherCsrf = (Invoke-Api /api/auth/csrf 200).Content | ConvertFrom-Json
$null = Invoke-Api $conversationPath 404
$null = Invoke-Api "$($conversationPath)?before=1" 404
$message = @{ requestId = [guid]::NewGuid(); content = 'Cross-account message' }
$null = Invoke-Api "$conversationPath/messages" 404 POST $message $otherCsrf.token
$null = Invoke-Api "$conversationPath/messages/stream" 404 POST $message $otherCsrf.token
$otherHistory = (Invoke-Api /api/conversations 200).Content | ConvertFrom-Json
if ($otherHistory.id -contains $conversation.id) {
    throw 'Conversation history exposed a conversation from another account.'
}
Write-Output 'Authentication and conversation ownership smoke test passed.'
